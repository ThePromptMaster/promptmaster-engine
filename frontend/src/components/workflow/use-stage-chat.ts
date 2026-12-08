'use client';

import { withFilePassages } from '@/lib/data/file-passages';
import { readProjectFileText } from '@/lib/supabase/project-files';
import { strayWorkingText } from '@/lib/workflow/working-text';
import { withinMessage, type MessageAttachment } from '@/lib/data/attachments';
import { withProjectCost, withRunRecord } from '@/lib/workflow/chat-run-record';
import { projectSpent } from '@/lib/supabase/project-cost';
import { accountSearchOf, keepAccountItems } from '@/lib/connections/account-found';
import { keepFound, renumberResponse, webAccessOf, withWebLine } from '@/lib/workflow/web-found';
import { savedNumbers } from '@/lib/workflow/sources';
import { RefusedRevision } from '@/lib/workflow/commit-check';

/**
 * The side chat's machinery: two modes, and the boundary between them.
 *
 * FR-08 and section 8 of the UX requirements ask for a chat that supports
 * "discussion that does not modify the artifact" *and* "modification
 * instructions that can be applied to a selected scope". Those are two very
 * different powers wearing the same input box, and the whole risk of the
 * feature is a user who cannot tell which one they are about to use.
 *
 * So the boundary is structural, not conventional:
 *
 * - **`discuss()` reaches exactly one endpoint — `chat-message`.** That
 *   endpoint creates no iteration and evaluates nothing; it returns a reply
 *   and nothing else. `discuss` does not call `appendStageVersion`, does not
 *   construct a `ScopeTarget`, and has no code path that could. A test asserts
 *   this, because it is the property that would break quietly.
 * - **`propose()` never writes either.** It resolves a scope, revises that
 *   scope's text, and returns a proposal for the user to look at. FR-09
 *   requires the affected scope to be shown before application, which means
 *   proposing and applying have to be two steps.
 * - **`accept()` is the only function here that appends a version**, and it
 *   appends — never mutates — so the prior version stays recoverable. `undo()`
 *   restores it, which is FR-08's third verb.
 *
 * The chat also has to survive a refresh: a thread the user cannot get back is
 * worse than no thread, and FR-01 lists the durable state a project keeps.
 * Persistence is to `conversation_messages`, keyed by project and stage.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api, ApiError } from '@/lib/api/client';
import { applyEdits, integrityLoss, PATCH_FROM_CHARS } from '@/lib/workflow/integrity';

/** Said when a rewrite came back cut off at the model's length limit (L-371). */
const CUT_OFF_REFUSED = 'The rewrite stopped at the length limit before the end of the text, so nothing was saved. Ask for a smaller change, or name the part to revise.';
import {
  loadStageChat,
  markStageChatApplied,
  markStageChatDiscarded,
  saveStageChatMessage,
  type ChatAccountSearch,
  type ChatWebSearch,
  type StageChatMessage,
} from '@/lib/supabase/conversation';
import { saveSources } from '@/lib/supabase/sources';
import { inputsFrom } from './use-stage-generation';
import { asIteration } from '@/lib/workflow/legacy';
import {
  appliedScopeLabel,
  describeScope,
  resolveScope,
  scopeNoun,
  spliceScope,
  type ScopeKind,
  type ScopeTarget,
} from './chat-scope';
import { listVersions, type NewVersion } from '@/lib/supabase/versions';
import { resolveInstruction, withoutStamps, type ResolvedInstruction } from '@/lib/workflow/version-stamp';
import type { ArtifactVersion, Project, ProjectFact } from '@/types/project';
import { factChangesFromRevision, isNewFact, newFactSource, withMeaningChanges, type FactChange } from '@/lib/workflow/fact-reconcile';
import { recordFacts, supersedeFact } from '@/lib/supabase/facts';
import type { ChatContext, ChatMessage } from '@/types';
import { spentOn, type Spent } from '@/lib/observability/spent';
import { describeLines, instructionSetsValue, keepUnasked } from '@/lib/workflow/preservation';
import { leftoverValues } from '@/lib/workflow/fact-values';
import { supersededFactValues } from '@/lib/workflow/facts';
import { notRemovedByUser } from '@/lib/workflow/removed-text';
import { addedClaims, noInventedDetails, suppliedText, type AddedClaim } from '@/lib/workflow/fact-boundary';
import { roleFields, roleRecord, type ChatRolePick, type RoleRecord } from '@/lib/workflow/chat-role';

/** An instruction as it was sent, ready to be drafted again. */
export interface RedraftRequest {
  instruction: string;
  kind: ScopeKind;
  options: { selection?: string; sectionId?: string; precedence?: string[] };
  /**
   * The draft itself failed (L-276: the server ran out of time, or the connection dropped):
   * the same request is offered again with nothing to retype, and is not saved twice.
   */
  failed?: boolean;
  /** The chat message the request was saved as, reused when it is sent again. */
  savedId?: string;
}

/** Said after a revision that failed, beside the button that sends it again (L-276). */
export const KEPT_FOR_RETRY = 'Your request is kept: press "Try this change again" below.';

/**
 * A refusal because the stage moved on under the proposal — Go saved a
 * version while it was being drafted (16 Oct, Sean, NORTHSTAR-2). The change
 * itself is still wanted; only the text it was drafted on is gone.
 */
export const isStaleBaseRefusal = (message: string): boolean => /^The stage changed while this revision was being made/.test(message);

/** A revision the user has been shown but has not yet accepted. */
export interface ChatProposal {
  /** The user's instruction, as they typed it. */
  instruction: string;
  /** Exactly the characters that would change. */
  target: ScopeTarget;
  /** A quoted preview of those characters — FR-09's "shown before". */
  before: string;
  /** What they would be replaced with. */
  after: string;
  /** The whole document as it would stand, ready to append. */
  nextContent: string;
  /** The document the proposal was made on; accepting it after the stage moved on is refused. */
  baseContent?: string;
  /** How it was asked for, so it can be drafted again on a newer version in one click. */
  ask?: RedraftRequest;
  /** The message row the instruction was persisted as, to stamp on accept. */
  messageId: string | null;
  changeSummary: string;
  /** How the version is recorded when accepted; defaults to 'chat_instruct'. */
  source?: string;
  /** The role the proposal was thought in (L-481): recorded on the version, whatever the chat holds by then. */
  thinking?: RoleRecord;
  /**
   * Accepted facts whose values the revision replaces (10 Oct, Sean: the draft
   * said Wednesday while the facts still said Thursday, and Go changed it back).
   * Offered with the revision; the ones the user keeps ticked are updated on accept.
   */
  factChanges?: FactChange[];
  /**
   * Lines the revision dropped without being asked, put back in `nextContent`
   * (14 Oct, Sean: a time change dropped "Confirm 12 attendees").
   */
  putBack?: string[];
  /** `nextContent` as the model returned it, for "Remove them anyway". */
  withoutPutBack?: string;
  /** Longer passages that went without being asked, reported only. */
  removedUnasked?: string[];
  /** Personal details it added that nobody supplied, when the project says not to invent them. */
  addedClaims?: AddedClaim[];
  /** The model's own working left in the revision ("see below", "correction to the line above"). */
  workingNotes?: string[];
  /**
   * A revision pasted back from outside PromptMaster that started from an
   * older version: only its edits were applied, keeping what changed since.
   */
  revisedFrom?: { version: number; head: number; edits: number };
}

/** What was applied last, so it can be undone without hunting for it. */
export interface AppliedRevision {
  scope: string;
  /** The version to restore to. Held from *before* the append. */
  previousVersionId: string | null;
  /** What changed, in one line (13 Oct, Sean: "a short explanation"). */
  summary?: string;
  /** What was checked on the saved text, each as one line (13 Oct). */
  checks?: { label: string; ok: boolean }[];
  /** Applied under "Routine decisions: handle them for me", without a click. */
  auto?: boolean;
}

interface Options {
  project: Project;
  /** The mode this stage is worked in (`modeForStage`, 26 Nov): the chat thinks the way its draft was written. */
  stageMode?: Project['mode'];
  /**
   * A role the user picked in the chat (L-481), for the next question or this conversation: sent instead of
   * the stage's mode, recorded with each reply and on a version saved from the chat. Never the project's.
   */
  role?: ChatRolePick | null;
  /** How the stage's own role is named and who chose it, for the record when no role was picked. */
  stageRole?: { name: string; chosenBy: 'stage' | 'project' };
  /** After a reply or a proposal: a role picked for the next question only is put down. */
  onRoleUsed?: () => void;
  stageId: string;
  stageLabel: string;
  /** The content of the version being viewed — what a scope resolves against. */
  content: string;
  /** The head version. Instructions apply to the head, never to an old one. */
  headVersion: ArtifactVersion | null;
  /** The number of the version on screen, when it is not the latest (31 Oct). */
  shownVersionNumber?: number | null;
  /** Called once a reply is saved, with the context that reply was written from (31 Oct). */
  onAnswered?: (context: ChatContext | undefined) => void;
  /** Absent on a surface with no store behind it; then nothing can be applied. */
  appendStageVersion?: (
    stageId: string,
    name: string,
    version: NewVersion
  ) => Promise<unknown>;
  restoreStageVersion?: (stageId: string, versionId: string) => Promise<void>;
  /** Where the user is: stage, workflow, outline, chapters, buttons (3 Oct call). */
  getChatContext?: () => ChatContext;
  /** A stage's name as the page shows it, so Go's recorded steps name their stage (26 Nov). */
  stageName?: (stageId: string) => string | undefined;
  /** What was attached, until a message carries it (5 Nov). */
  nextMessageAttachments?: { current: MessageAttachment[] };
  /** After facts were updated with a revision, so the project reloads them. */
  onFactsChanged?: () => Promise<unknown> | void;
  /**
   * Replace the project's stored objective or constraints, as an instruction
   * the user ticked asks (1 Nov). The brief-change watcher records the old
   * text and reopens what relied on it.
   */
  onPatchSetup?: (patch: { objective?: string; constraints?: string; output_format?: string }) => Promise<unknown> | void;
  /** After the chat saved web sources, so the project reloads them (22 Oct). */
  onSourcesChanged?: () => Promise<unknown> | void;
  /** The requirements checked on a revision's saved text, each met or not (13 Oct). */
  checkRevision?: (content: string) => { label: string; ok: boolean }[];
  /**
   * Routine revisions are the user's delegated decision (13 Oct, Sean: "If
   * I've authorized routine revisions, it should apply them within that
   * authority and report what changed"). A proposal that changes no fact is
   * then applied at once; one that does still waits for the click.
   */
  autoApply?: boolean;
}

/**
 * The stage's content as the `Iteration` the conversation endpoints expect.
 *
 * Those endpoints predate stages and are shaped around the retired
 * five-phase flow, but the only field either prompt reads from an iteration is
 * `output` (and `iteration_number`, to label it). Assembling one here is what
 * lets the side chat reuse three endpoints, three prompt builders and their
 * tests without a backend change.
 */

/** The thread without instructions that never changed the document. */
export function inForce(messages: readonly StageChatMessage[]): StageChatMessage[] {
  return messages.filter((m) => !(m.role === 'user' && m.mode === 'instruct' && !m.appliedVersionId));
}

/**
 * The thread as the backend wants it: role and content, nothing else.
 *
 * Numbered from 1: the conversation carried over from the start screen was
 * stored as iteration 0 until 22 Oct, and the backend refuses a message below
 * 1 — every question asked under it failed with a 422.
 */
export function asHistory(messages: StageChatMessage[]): ChatMessage[] {
  return messages.map(({ id, iteration_number, role, content, created_at }) => ({
    id,
    iteration_number: Math.max(1, iteration_number),
    role,
    content,
    created_at,
  }));
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function useStageChat({
  project,
  stageMode,
  stageId,
  stageLabel,
  content,
  headVersion,
  shownVersionNumber,
  onAnswered,
  appendStageVersion,
  restoreStageVersion,
  getChatContext,
  stageName,
  nextMessageAttachments,
  onFactsChanged,
  onPatchSetup,
  onSourcesChanged,
  checkRevision,
  autoApply = false,
  role = null,
  stageRole,
  onRoleUsed,
}: Options) {
  const thinking = stageMode ?? project.mode;
  // What the chat sends for its role, and what it records (L-481).
  const { custom_name, custom_preamble, custom_tone } = project;
  const sent = useMemo(
    () => roleFields(role, thinking, { mode: project.mode, custom_name, custom_preamble, custom_tone }),
    [role, thinking, project.mode, custom_name, custom_preamble, custom_tone]
  );
  /** The role fields the latest reply was thought in: the actions offered for it think the same way. */
  const repliedAs = useRef<ReturnType<typeof roleFields> | null>(null);
  // The role the latest reply was thought in, for what is saved from it (L-482: an entry added from the chat).
  const repliedRole = useRef<RoleRecord | null>(null);
  const usedRole = useMemo(
    () => roleRecord(role, thinking, stageRole?.chosenBy ?? 'stage', stageRole?.name ?? thinking),
    [role, thinking, stageRole?.chosenBy, stageRole?.name]
  );
  const [messages, setMessages] = useState<StageChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<ChatProposal | null>(null);
  /** A change refused only because the stage moved on: "Apply my change to the new version". */
  const [redo, setRedo] = useState<RedraftRequest | null>(null);
  const [applied, setApplied] = useState<AppliedRevision | null>(null);

  // A reply that lands after the user has moved to another stage belongs to a
  // thread that is no longer on screen; dropping it is better than writing it
  // into the wrong one.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // The thread on screen. A reply that comes back after the user moved to
  // another project or stage is saved to its own thread and not shown here.
  const thread = useRef(`${project.id}:${stageId}`);
  thread.current = `${project.id}:${stageId}`;

  useEffect(() => {
    let current = true;
    // Another project's or stage's thread is never shown, nor sent as history,
    // while this one loads (Sean, 10 Oct, email 6.9: the churn project's chat
    // answered about tariffs — the thread of another project's stage with the
    // same id, still on screen when the page moved between projects).
    setMessages([]);
    setLoading(true);
    setProposal(null);
    setApplied(null);
    setError(null);
    loadStageChat(project.id, stageId)
      .then((rows) => {
        if (!current) return;
        setMessages(rows);
      })
      .catch(() => {
        if (current) setMessages([]);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [project.id, stageId]);

  // The version the user is reading, which is what the chat is asked about —
  // not always the latest (31 Oct, Sean: "wrong version numbers"). A new
  // version is numbered after the latest.
  const headNumber = headVersion?.version_number ?? 1;
  const versionNumber = shownVersionNumber ?? headNumber;

  const persist = useCallback(
    async (
      role: 'user' | 'assistant',
      text: string,
      mode: 'discuss' | 'instruct',
      scope?: string,
      web?: ChatWebSearch | null,
      spent?: Spent | null,
      accounts?: ChatAccountSearch | null,
      thinkingAs?: string | null
    ): Promise<StageChatMessage> => {
      const own = `${project.id}:${stageId}`;
      const saved = await saveStageChatMessage({
        project_id: project.id,
        stage_id: stageId,
        version_id: headVersion?.id ?? null,
        iteration_number: versionNumber,
        role,
        content: text,
        mode,
        scope: scope ?? null,
        web: web ?? null,
        accounts: accounts ?? null,
        spent: spent ? { cost: spent.cost, unpriced: spent.unpriced } : null,
        thinking_as: role === 'assistant' ? thinkingAs ?? null : null,
      });
      if (live.current && thread.current === own) setMessages((prior) => [...prior, saved]);
      return saved;
    },
    [project.id, stageId, headVersion?.id, versionNumber]
  );

  /**
   * Ask a question. Reaches `chat-message` and nothing else.
   *
   * There is no branch in here that can append a version, and that is the
   * point: "this will not change your document" has to be true by
   * construction, not by the caller remembering to pass the right flag.
   */
  const discuss = useCallback(
    async (text: string) => {
      const message = text.trim();
      if (!message || busy || loading) return;
      setBusy(true);
      setError(null);

      try {
        const priorHistory = asHistory(messages);
        await persist('user', message, 'discuss');
        // The run as recorded now, not as this tab last saw it (5 Nov), and what the whole
        // project has cost, read as the piggy bank reads it (26 Nov).
        const built = getChatContext?.();
        const [withRun, spentNow] = built
          ? await Promise.all([withRunRecord(built, project.id, Date.now(), stageName), projectSpent(project.id)])
          : [built, null];
        const costed = withRun ? withProjectCost(withRun, spentNow) : withRun;
        // The passages of the project's documents that bear on the question, with their file and lines (L-481).
        const sentContext = costed ? await withFilePassages(costed, project.data_files, message, readProjectFileText) : costed;
        const attachments = withinMessage(nextMessageAttachments?.current ?? []);

        const response = await api.chatMessage({
          inputs: { ...inputsFrom(project), ...sent },
          active_iteration: asIteration(content, versionNumber, sent.mode),
          chat_history: priorHistory,
          user_message: message,
          model: project.model,
          context: sentContext,
          web_access: project.web_access ?? 'off',
          account_search: project.account_search === 'on' ? await accountSearchOf(project) : 'off',
          ...(attachments.length ? { attachments } : {}),
        });
        // Carried only once the reply is back: a failed send keeps them for the next try.
        if (nextMessageAttachments) nextMessageAttachments.current = [];

        // The sources the reply cites are saved before the reply is, so a
        // reloaded thread never shows an [S#] the project does not hold
        // (22 Oct). They are numbered after the saved ones, as saveSources
        // appends them.
        let web: ChatWebSearch | null = null;
        if (response.web_query) {
          const found = response.web_sources ?? [];
          const saved = found.length ? await saveSources(project, found, { query: response.web_query, stageId }) : [];
          // A find already on record keeps its own number (31 Oct).
          renumberResponse(response, savedNumbers(project.sources, found, saved));
          if (saved.length) await onSourcesChanged?.();
          web = { query: response.web_query, saved: saved.length };
        } else if (response.web_note) {
          web = { query: '', saved: 0, note: response.web_note };
        }

        // What a search of the person's accounts read joins the project (8 Nov, L-203).
        const accounts = await keepAccountItems(project.id, response);

        // What the reply cost, kept with it (31 Oct, client: "Billing isn't visible").
        await persist(
          'assistant', response.assistant_message.content, 'discuss', undefined, web, spentOn(response),
          accounts ? { query: accounts.query, read: accounts.read, ...(accounts.note ? { note: accounts.note } : {}) } : null,
          usedRole.name
        );
        repliedAs.current = sent;
        repliedRole.current = usedRole;
        onAnswered?.(sentContext);
        onRoleUsed?.();
      } catch (err) {
        if (live.current) {
          setError(errorText(err, 'Could not reach the model. Try again in a moment.'));
        }
      } finally {
        if (live.current) setBusy(false);
      }
    },
    [busy, loading, messages, persist, project, stageId, content, versionNumber, getChatContext, onSourcesChanged, onAnswered, stageName, sent, usedRole.name, onRoleUsed]
  );

  /**
   * A revision checked against the text it was made from (14 Oct): what it
   * dropped without being asked is put back, and — when the project says not
   * to invent details — the personal details it added are found.
   */
  const checkedRevision = useCallback(
    async (before: string, revised: string, instruction: string, said: readonly string[]) => {
      // The same guard as Go's (L-403, Cedar Span's "Change it → Apply and record" kept the old Dec 8 row):
      // a line stating a value a fact replaced is not put back, nor, when the instruction or a fact moves a
      // value, a line worked out from the old one.
      const superseded = supersededFactValues(project.facts, (project.inherited?.inForce ?? []).filter((r) => !r.exceptedBy).map((r) => r.fact.statement));
      const removedByUser = notRemovedByUser(project.removed_text);
      const kept = keepUnasked(
        before, revised, instruction,
        (line) => leftoverValues(line, superseded, { derivedIn: before }).length === 0 && removedByUser(line),
        false,
        instructionSetsValue(instruction)
      );
      const claims = noInventedDetails(project, said)
        ? await addedClaims({ before, after: kept.text, supplied: suppliedText(project, said), instruction, model: project.model })
        : [];
      return {
        nextContent: kept.text,
        putBack: kept.restored,
        fields: {
          ...(kept.restored.length ? { putBack: kept.restored, withoutPutBack: revised } : {}),
          ...(kept.reported.length ? { removedUnasked: kept.reported } : {}),
          ...(claims.length ? { addedClaims: claims } : {}),
          ...(strayWorkingText(kept.text).length ? { workingNotes: strayWorkingText(kept.text) } : {}),
        },
      };
    },
    [project]
  );

  /**
   * Draft a revision of one scope and return it for review. Writes nothing.
   *
   * The scope's text is handed to `apply-to-answer` as the version under
   * discussion, so what comes back is a revision *of that passage* rather than
   * of the whole artifact — which is what makes selection and section scopes
   * mean anything.
   */
  /**
   * What a typed instruction asks for, as it will be sent (17 Oct, Sean: work
   * alongside other assistants). Text pasted back from an export whose stamp
   * names an older version of this stage was revised from that version: sent
   * whole, it would undo what changed here since, so only the user's own edits
   * against it go. The conflict check reads this too, so it never asks about a
   * value the user did not touch. Stamps never reach the model or the document.
   */
  const instructionFor = useCallback(
    (typed: string, kind: ScopeKind): Promise<ResolvedInstruction> =>
      resolveInstruction(typed, {
        wholeDocument: kind === 'document',
        stageId,
        head: headVersion,
        loadVersion: async (n) => (headVersion ? (await listVersions(headVersion.artifact_id)).find((v) => v.version_number === n) : undefined),
      }),
    [headVersion, stageId]
  );

  const propose = useCallback(
    async (
      instruction: string,
      kind: ScopeKind,
      options: {
        selection?: string;
        sectionId?: string;
        precedence?: string[];
        /**
         * The project's facts as they now stand, when the caller has just
         * changed them (L-263: an approval the user confirmed, saved before the
         * revision). The project prop still holds the earlier list until the
         * store reloads, and the revision's fact check would offer the old
         * fact's change again.
         */
        facts?: readonly ProjectFact[];
        /** The chat message this request was already saved as (a retry after a failure, L-276). */
        savedId?: string;
      } = {}
    ) => {
      const typed = instruction.trim();
      const current = options.facts ? { ...project, facts: [...options.facts] } : project;
      if (!typed || busy || loading) return;
      // An export's version stamps never reach the document or the model as words.
      const text = withoutStamps(typed) || typed;

      const target = resolveScope(content, kind, options);
      if (!target) {
        // Never widen to the whole document. A selection that cannot be found
        // in the source, or a section that has moved, is a refusal.
        setError(
          kind === 'selection'
            ? 'That selection is not in this version of the text. Select inside the draft and try again.'
            : `There is no ${kind} to revise here yet.`
        );
        return;
      }

      setBusy(true);
      setError(null);
      let savedId = options.savedId;

      try {
        // An instruction that was never applied — discarded, set aside, or
        // replaced by this one — is not part of the document. Sent as history,
        // the model applied it anyway (18 Oct, production pass: a discarded
        // "$17,000" correction came back with an unrelated edit).
        const priorHistory = asHistory(inForce(messages));
        setRedo(null);

        // Revised elsewhere from an older version: only the user's own edits go.
        const resolved = await instructionFor(typed, kind);
        if ('error' in resolved) {
          if (live.current) setError(resolved.error);
          return;
        }
        const { ask, revisedFrom } = resolved;

        // Sent again after a failure, the request is the message already saved (22 Nov, Sean:
        // his instruction was saved twice, one per press, and never answered).
        savedId = savedId ?? (await persist('user', text, 'instruct', target.label)).id;
        const saved = { id: savedId };

        // The persisted message is the user's own words; the message *sent*
        // adds the scope contract, because `apply-to-answer` was written for
        // whole answers and would otherwise be entitled to return one.
        const scoped: ChatMessage = {
          id: `${saved.id}-scoped`,
          iteration_number: versionNumber,
          role: 'user',
          content:
            `Revise ONLY the passage given as the current version. It is ` +
            `${scopeNoun(kind)} of a longer document, not the whole of it. Return the ` +
            `revised passage alone — no preamble, no surrounding text, no commentary.\n\n` +
            `Instruction: ${ask}` +
            // PM-24: what the user decided when this instruction conflicted with something.
            (options.precedence?.length ? `\n\n${options.precedence.join('\n')}` : ''),
          created_at: new Date().toISOString(),
        };

        // A long text takes a targeted change as exact edits applied in code, never a rewrite of the
        // whole (L-372, 28 Nov, Sean's Regge S2: a two-line repair rewrote 38,000 characters, ran out
        // of room mid-bibliography, and the cut text was saved). A change the edits cannot carry is
        // rewritten as before, and the rewrite is refused if it was cut off or lost the text's ending.
        let patched: { text: string; note: string } | null = null;
        if (target.text.length >= PATCH_FROM_CHARS) {
          const res = await api
            .patchEdit({ inputs: { ...inputsFrom(current), ...sent }, text: target.text, instruction: [ask, ...(options.precedence ?? [])].join('\n\n'), stage_label: stageLabel, model: project.model })
            .catch(() => null);
          const applied = res && !res.rewrite_needed ? applyEdits(target.text, res.edits) : null;
          if (applied) patched = { text: applied, note: res?.note ?? '' };
        }
        const response = patched
          ? null
          : await api.applyToAnswer({
              inputs: { ...inputsFrom(current), ...sent },
              active_iteration: asIteration(target.text, versionNumber, thinking),
              chat_history: [...priorHistory, scoped],
              iteration_number: headNumber + 1,
              model: project.model,
              web_access: webAccessOf(project),
            });
        // Saved before the revision is offered, so what it cites is on record (22 Oct).
        const web = response ? await keepFound(project, response, { stageId }) : null;

        if (response?.finish_reason === 'length') {
          if (live.current) setError(CUT_OFF_REFUSED);
          return;
        }
        const after = (patched ? patched.text : response?.iteration.output ?? '').trim();
        if (!after) {
          if (live.current) setError('The revision came back empty. Try rewording it.');
          return;
        }

        if (!live.current) return;
        const spliced = spliceScope(content, target, after);
        const checked = await checkedRevision(content, spliced, ask, [...inForce(messages).filter((m) => m.role === 'user').map((m) => m.content), ask]);
        if (!live.current) return;
        // Nothing that lost its ending is offered, let alone saved by itself under "Handle them for me".
        const loss = integrityLoss(content, checked.nextContent, ask, { usersOwnWords: true });
        if (loss) {
          setError(`${loss.reason}. Nothing was changed: ask for a smaller change, or name the part to revise.`);
          return;
        }
        setProposal({
          // What the user decided travels with the instruction it answered.
          // Saved bare, "Write them as approved" was read by every later
          // prompt as the user's instruction, though they had chosen to keep
          // the recorded approval — and the objective check then held the
          // work to the values they declined (18 Oct, production pass).
          instruction: withDecision(ask, options.precedence),
          target,
          before: describeScope(target),
          after: checked.putBack.length && kind === 'document' ? checked.nextContent : after,
          nextContent: checked.nextContent,
          ...checked.fields,
          baseContent: content,
          ask: { instruction: text, kind, options },
          messageId: saved.id,
          thinking: usedRole,
          factChanges: await withMeaningChanges(
            factChangesFromRevision({ facts: current.facts, instruction: ask, before: content, after: checked.nextContent }),
            { facts: current.facts, instruction: ask, before: content, after: checked.nextContent, model: project.model, setup: { objective: project.objective ?? '', constraints: project.constraints ?? '', output_format: project.output_format ?? '' } },
            (req) => api.revisionFacts(req)
          ),
          changeSummary: withWebLine(
            (patched ? (patched.note ? `Edited in place: ${patched.note}` : '') : response?.iteration.summary?.trim()) || `Revised ${scopeNoun(kind)} from the side chat: ${text}`,
            web
          ),
          revisedFrom,
        });
        onRoleUsed?.();
      } catch (err) {
        if (live.current) {
          // Nothing to retype (L-276; 22 Nov, Sean, Migration Week: "said nothing was changed",
          // and the box was empty). The request stays on offer with one button.
          const { selection, sectionId, precedence } = options;
          setRedo({ instruction: typed, kind, options: { selection, sectionId, precedence }, failed: true, savedId });
          setError(`${errorText(err, 'Could not draft that revision. Nothing was changed.')} ${KEPT_FOR_RETRY}`);
        }
      } finally {
        if (live.current) setBusy(false);
      }
    },
    [busy, loading, content, messages, persist, project, versionNumber, headNumber, checkedRevision, instructionFor, stageId, stageLabel, thinking, sent, usedRole, onRoleUsed]
  );

  /**
   * "Save as New Version" from the original core (PM-10): turn the discussion
   * so far into a revised draft of the whole document. Like an instruction it
   * is only a proposal — it is shown before anything is written.
   */
  const saveDiscussion = useCallback(async () => {
    if (busy || messages.length === 0) return;
    const target = resolveScope(content, 'document', {});
    if (!target) {
      setError('There is no draft here to revise yet.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await api.saveAsNewVersion({
        inputs: { ...inputsFrom(project), ...sent },
        active_iteration: asIteration(content, versionNumber, sent.mode),
        chat_history: asHistory(messages),
        iteration_number: headNumber + 1,
        model: project.model,
        context: getChatContext?.(),
        web_access: webAccessOf(project),
      });
      const web = await keepFound(project, response, { stageId });
      const after = response.iteration.output.trim();
      if (response.finish_reason === 'length') {
        if (live.current) setError(CUT_OFF_REFUSED);
        return;
      }
      if (!after) {
        if (live.current) setError('The new version came back empty. Try again in a moment.');
        return;
      }
      if (!live.current) return;
      const said = messages.filter((m) => m.role === 'user').map((m) => m.content);
      const checked = await checkedRevision(content, after, said.join('\n'), said);
      if (!live.current) return;
      const loss = integrityLoss(content, checked.nextContent, said.join('\n'), { usersOwnWords: true });
      if (loss) {
        setError(`${loss.reason}. Nothing was changed.`);
        return;
      }
      setProposal({
        instruction: 'Save the discussion as a new version',
        target,
        before: describeScope(target),
        after: checked.nextContent,
        nextContent: checked.nextContent,
        ...checked.fields,
        baseContent: content,
        messageId: null,
        changeSummary: withWebLine(response.iteration.summary?.trim() || 'Revised from the side-chat discussion.', web),
        source: 'chat_save',
        thinking: usedRole,
      });
      onRoleUsed?.();
    } catch (err) {
      if (live.current) setError(errorText(err, 'Could not turn the discussion into a new version.'));
    } finally {
      if (live.current) setBusy(false);
    }
  }, [busy, messages, content, project, versionNumber, headNumber, getChatContext, checkedRevision, stageId, sent, usedRole, onRoleUsed]);

  /**
   * Accept the proposal: append it as a new version.
   *
   * Appending, not mutating — `artifact_versions` is append-only and the
   * version this replaces stays exactly where it was, which is what
   * "recoverable new version" means in FR-08.
   */
  /** The proposal applied without a click under delegated routine decisions. */
  const autoRef = useRef<ChatProposal | null>(null);

  const accept = useCallback(async (updateFactIds?: readonly string[]) => {
    if (!proposal || !appendStageVersion || busy) return;
    setBusy(true);
    setError(null);

    const previousVersionId = headVersion?.id ?? null;
    try {
      const saved = await appendStageVersion(stageId, stageLabel, {
        content: proposal.nextContent,
        source_operation: proposal.source ?? 'chat_instruct',
        ...(proposal.baseContent !== undefined ? { base_content: proposal.baseContent } : {}),
        instruction: proposal.instruction,
        model: project.model,
        mode: (proposal.thinking?.mode as Project['mode'] | undefined) ?? sent.mode,
        role: proposal.thinking ?? usedRole,
        change_summary: proposal.changeSummary,
      });
      // The same text as an approved version is not saved again (L-365): the version that stands came
      // back. Said as no change, with no Restore to offer (1 Dec second pass, Pine Bell: the chat said
      // "Applied" and offered "Restore the previous version", which would have gone back past approved v4).
      if (previousVersionId && (saved as { id?: string } | null | undefined)?.id === previousVersionId) {
        await persist('assistant', `No change saved: the revision is word for word v${headNumber}, which stays current.`, 'instruct');
        if (live.current) setProposal(null);
        return;
      }

      // The facts the user kept ticked take the revision's values, in the
      // same step, so no later prompt is told the old ones outrank it.
      const chosen = (proposal.factChanges ?? []).filter((c) => !updateFactIds || updateFactIds.includes(c.fact.id));
      let factsUpdated = 0;
      const setupUpdated: string[] = [];
      // The setup fields go in one patch, one save (2 Nov: a save per field,
      // then a reload, showed "changed in another tab" with one tab open).
      const setupChosen = chosen.filter((c) => c.setup);
      if (setupChosen.length && onPatchSetup) {
        try {
          await onPatchSetup(Object.fromEntries(setupChosen.map((c) => [c.setup!, c.proposed])));
          setupUpdated.push(...setupChosen.map((c) => (c.setup === 'output_format' ? 'output format' : c.setup!)));
        } catch {
          // The version is saved; the setup is still editable in Project setup.
        }
      }
      for (const c of chosen) {
        try {
          const from = { via: 'revision', stage_id: stageId, instruction: proposal.instruction.slice(0, 500) };
          if (c.setup) continue;
          if (isNewFact(c)) await recordFacts(project, [{ statement: c.proposed, kind: c.fact.kind, source_kind: 'user_edit', source_ref: newFactSource(c, from) }]);
          else await supersedeFact(project, c.fact, c.proposed, from);
          factsUpdated += 1;
        } catch {
          // The version is saved; a fact that could not be changed is said below.
        }
      }
      const factsChosen = chosen.filter((c) => !c.setup).length;
      if (factsChosen) await onFactsChanged?.();
      if (factsUpdated < factsChosen && live.current) {
        setError(`The revision was saved, but ${factsChosen - factsUpdated} of the facts could not be updated. Change them in Facts and requirements, or Go will treat the old values as current.`);
      }

      // What the transcript keeps says the revision's own length, measured as
      // the stage's limits measure it — not the length the scope was chosen
      // with (2 Nov, Sean: "Applied to the whole document — 661 words" was
      // the plan before his change, read as the revision's count).
      const measured = checkRevision?.(proposal.nextContent) ?? [];
      const scopeNow = appliedScopeLabel(proposal.target.label, proposal.nextContent, proposal.target.kind, measured.length > 0);
      await persist(
        'assistant',
        `Applied to ${scopeNow.toLowerCase()}.` +
          (measured.length ? ` Measured in code on the new version: ${measured.map((c) => `${c.label} (${c.ok ? 'met' : 'not met'})`).join('; ')}.` : '') +
          ' The previous version is kept and can be restored.' +
          (factsUpdated ? ` Recorded ${factsUpdated === 1 ? 'one fact' : `${factsUpdated} facts`} with it.` : '') +
          (setupUpdated.length ? ` Updated the project's ${setupUpdated.length > 2 ? `${setupUpdated.slice(0, -1).join(', ')} and ${setupUpdated.at(-1)}` : setupUpdated.join(' and ')}; the earlier wording is kept in the brief's history.` : ''),
        'instruct',
        scopeNow
      );

      if (proposal.messageId) {
        // Applied, so no longer a pending instruction for the next conflict check.
        const appliedId = proposal.messageId;
        setMessages((prev) => prev.map((m) => (m.id === appliedId ? { ...m, appliedVersionId: previousVersionId ?? '' } : m)));
        // Best-effort breadcrumb; the version is already safely written.
        void markStageChatApplied(
          proposal.messageId,
          previousVersionId ?? '',
          proposal.target.label
        ).catch(() => {});
      }

      if (live.current) {
        setApplied({
          scope: scopeNow,
          previousVersionId,
          summary: proposal.changeSummary,
          checks: [
            ...(proposal.putBack?.length && proposal.nextContent !== proposal.withoutPutBack
              ? [{ label: `Kept ${describeLines(proposal.putBack)}, which the change did not ask to remove`, ok: true }]
              : []),
            ...(proposal.addedClaims?.length ? [{ label: `Kept details you did not supply: ${describeLines(proposal.addedClaims.map((c) => c.quote))}`, ok: false }] : []),
            ...measured,
          ],
          auto: autoRef.current === proposal,
        });
        setProposal(null);
      }
    } catch (e) {
      // A refusal says why (6 Oct production pass: the stage had been edited
      // under the proposal, and the chat only said "Could not save").
      if (live.current) {
        if (e instanceof RefusedRevision && isStaleBaseRefusal(e.message) && proposal.ask) {
          // Nothing to retype: the same instruction, drafted on the new version.
          // 17 Oct (Sean, FIELDGUIDE): the refusal left him unsure what to
          // press. It says the change is kept and names the one button.
          setError(`${e.message}. Your change is kept but not applied yet — press "Apply my change to the new version" below.`);
          setRedo(proposal.ask);
          setProposal(null);
        } else {
          setError(e instanceof RefusedRevision ? `${e.message}. Draft it again from the current version.` : 'Could not save that revision. Nothing was changed.');
        }
      }
    } finally {
      if (live.current) setBusy(false);
    }
  }, [proposal, appendStageVersion, busy, headVersion?.id, headNumber, stageId, stageLabel, project, persist, onFactsChanged, onPatchSetup, checkRevision, sent.mode, usedRole]);

  // Under delegated routine decisions, a proposal that changes no accepted
  // fact is applied as soon as it is drafted, once (13 Oct). The previous
  // version stays one click away on the notice.
  useEffect(() => {
    if (!autoApply || !proposal || busy || autoRef.current === proposal) return;
    // Details nobody supplied are the user's to keep or take out (14 Oct).
    if (proposal.factChanges?.length || proposal.addedClaims?.length || !appendStageVersion) return;
    autoRef.current = proposal;
    void accept();
  }, [autoApply, proposal, busy, appendStageVersion, accept]);

  /** "Remove them anyway" / "Keep them": whether the lines put back stay put back. */
  const togglePutBack = useCallback(() => {
    setProposal((p) => {
      if (!p?.putBack?.length || p.withoutPutBack === undefined) return p;
      const kept = keepUnasked(p.baseContent ?? content, p.withoutPutBack, '', notRemovedByUser(project.removed_text)).text;
      const next = p.nextContent === p.withoutPutBack ? kept : p.withoutPutBack;
      return { ...p, nextContent: next, after: p.target.kind === 'document' ? next : p.after };
    });
  }, [content, project.removed_text]);

  /**
   * A proposal discarded or taken back to adjust never changed anything: its
   * instruction is marked so, and is no longer sent as history or counted as
   * pending (18 Oct, production pass).
   */
  const setAside = useCallback((p: ChatProposal | null) => {
    const id = p?.messageId;
    if (!id) return;
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, discarded: true } : m)));
    // Best-effort, and never in the way of closing the proposal.
    void Promise.resolve().then(() => markStageChatDiscarded(id, p.target.label)).catch(() => undefined);
  }, []);

  /** "Adjust": the instruction back in the box, the proposal set aside, nothing saved. */
  const adjust = useCallback((): string => {
    // The words the user typed, without the recorded decision.
    const text = proposal?.ask?.instruction ?? proposal?.instruction ?? '';
    setAside(proposal);
    setProposal(null);
    setError(null);
    return text;
  }, [proposal, setAside]);

  /**
   * Discard the proposal.
   *
   * Local state only, on purpose: nothing was written when it was proposed, so
   * there is nothing to undo — the artifact is untouched and stays untouched.
   */
  const discard = useCallback(() => {
    setAside(proposal);
    setProposal(null);
    setError(null);
  }, [proposal, setAside]);

  /** FR-08's third verb: put back the version the revision replaced. */
  const undo = useCallback(async () => {
    if (!applied?.previousVersionId || !restoreStageVersion || busy) return;
    setBusy(true);
    try {
      await restoreStageVersion(stageId, applied.previousVersionId);
      if (live.current) setApplied(null);
    } catch {
      if (live.current) setError('Could not restore the previous version.');
    } finally {
      if (live.current) setBusy(false);
    }
  }, [applied, restoreStageVersion, busy, stageId]);

  const dismissApplied = useCallback(() => setApplied(null), []);

  /** "Apply my change to the new version": the refused instruction, drafted again on the current text. */
  const redraft = useCallback(async () => {
    if (!redo) return;
    const ask = redo;
    setRedo(null);
    await propose(ask.instruction, ask.kind, { ...ask.options, ...(ask.savedId ? { savedId: ask.savedId } : {}) });
  }, [redo, propose]);

  return {
    instructionFor,
    messages,
    loading,
    busy,
    error,
    proposal,
    applied,
    discuss,
    propose,
    saveDiscussion,
    accept,
    adjust,
    discard,
    togglePutBack,
    undo,
    dismissApplied,
    /** A change refused because the stage moved on, waiting to be drafted again. */
    redo,
    redraft,
    /** True when this surface can write at all. */
    canApply: Boolean(appendStageVersion),
    canUndo: Boolean(restoreStageVersion),
    /** The mode and persona the latest reply was thought in (L-481). */
    repliedAs: () => repliedAs.current ?? sent,
    /** The role record of the latest reply, for a version saved from its actions. */
    repliedRole: () => repliedRole.current ?? usedRole,
  };
}

/**
 * An instruction as it is recorded on the version it made: with the user's
 * answer to any "which takes priority?" question, so a later prompt never
 * reads a request the user declined as one they gave.
 */
export function withDecision(instruction: string, precedence: readonly string[] | undefined): string {
  const notes = (precedence ?? []).map((n) => n.trim()).filter(Boolean);
  return notes.length ? `${instruction}\n\nDecided when this was applied: ${notes.join(' ')}` : instruction;
}
