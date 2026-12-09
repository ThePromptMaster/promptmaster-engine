'use client';

import { isQuickAnswer } from '@/lib/workflow/quick';
import { hasConnectedAccount } from '@/lib/connections/account-found';
import { loadGoAutostart } from '@/lib/supabase/preferences';
import { GoAutostartCheck } from '@/components/projects/go-autostart-check';
import { designDepth, oneStageFor } from '@/lib/workflow/request-size';
import { formOf } from '@/lib/workflow/work-form';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatNumber } from '@/lib/i18n/format';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { useAuth } from '@/hooks/use-auth';
import { SetupCard, type SetupDraft } from '@/components/projects/setup-card';
import { RemovedWorkflows, useWorkflowWords } from '@/components/projects/workflow-picker';
import { useLocale, useT } from '@/lib/i18n/i18n-provider';
import { getLocale, tr } from '@/lib/i18n/store';
import { CustomWorkflowDesigner } from '@/components/projects/custom-workflow-designer';
import { ColourMenu } from '@/components/shared/colour-preferences';
import { FrontDoor, itemsRead, type DraftBrief, type Turn } from '@/components/projects/front-door';
import { conversationMaterial } from '@/lib/projects/conversation-material';
import { saveStageChatMessage } from '@/lib/supabase/conversation';
import { saveSources } from '@/lib/supabase/sources';
import type { ProjectSource } from '@/types/project';
import { DraftStatus, type DraftSaveState } from '@/components/projects/draft-status';
import { recordFacts, type NewFact } from '@/lib/supabase/facts';
import { assumedByModel } from '@/lib/workflow/facts';
import { designFromTemplate, templateFromDesign } from '@/lib/workflow/custom';
import { approvalsFromText, designFromStages, keepsStatedStages, statedStages } from '@/lib/workflow/stated-stages';
import { validateTemplate } from '@/lib/workflow/validate';
import { AutoGrowTextarea } from '@/components/shared/auto-grow-textarea';
import { api } from '@/lib/api/client';
import { createProject, hardDeleteProject } from '@/lib/supabase/projects';
import { setRequestLanguage } from '@/lib/api/language';
import { LANGUAGES, resolveLanguage, startLanguage, type LanguageCode } from '@/lib/workflow/languages';
import { appendWorkflowEvent, getLatestTemplate, listRemovedTemplates, listTemplates, publishUserTemplate, setTemplateRemoved } from '@/lib/supabase/workflow';
import { createArtifact } from '@/lib/supabase/versions';
import type { WorkflowTemplate } from '@/lib/workflow/types';
import type { SetupRationale } from '@/types';
import { splitAsk } from '@/lib/projects/split-ask';
import { StartAttachments, type StartImage } from '@/components/projects/start-attachments';
import { documentsCut, documentsOf, materialFrom, setupMaterial, type PreparedFile } from '@/lib/data/attachments';
import { contextFromDocuments } from '@/lib/data/extract-text';
import { imagePreview } from '@/lib/data/preview';
import { errorMessage } from '@/lib/data/clean-text';
import { CONTEXT_REQUEST_CHARS } from '@/lib/data/context-for-request';
import { INPUT_LIMITS } from '@/lib/projects/input-limits';
import { ExampleCards } from '@/components/examples/example-cards';
import { PromptyHelp } from '@/components/examples/prompty-help';
import { MyPresetsButton } from '@/components/presets/my-presets';
import { goalFromSearch, takeStartGoal } from '@/lib/projects/example-goals';
import { takeStartFiles } from '@/lib/projects/start-handoff';
import { looksLikeManuscript, splitChapters } from '@/lib/data/chapters';
import { importManuscript, manuscriptNote, takesManuscript } from '@/lib/outline/import-manuscript';
import { mergeThirdParty, takeStartItems } from '@/lib/connections/items';
import { CarriedItems } from '@/components/personalize/carried-items';
import type { ThirdPartyItem } from '@/types';
import { attachProjectFile } from '@/lib/supabase/project-files';
import { LimitCounter } from '@/components/shared/limit-counter';
import { clearSetupDraft, loadSetupDraft, saveSetupDraft } from '@/lib/supabase/setup-drafts';
import { SIMPLE_GUIDE_QUESTIONS, useExperience } from '@/lib/projects/experience';
import { sourceAccessNote } from '@/lib/projects/links';
import { describeDraft, worthKeeping, type DesignerState, type FrontDoorState, type SetupDraftState } from '@/lib/projects/setup-draft';
import { SampleField } from '@/components/projects/sample-field';

/**
 * PM-09 — the unified entry.
 *
 * The old page opened on "What are you making? Book / Research / Single
 * output", which asked the user to know the right workflow before they had
 * said what they wanted. Sean wanted the original PromptMaster opening back:
 * "What do you want to do or figure out?", with two ways in — "I know what I
 * want to do" and "Guide me / ask me questions" — and PromptMaster
 * recommending the workflow and mode from the objective.
 *
 *   ask ──I know──────────────────────────▶ setup ──Start──▶ project
 *    └──Start a conversation──▶ talk (+ Ask me questions) ──▶ setup or project
 *
 * "Ask me questions" lives in the conversation, beside the outline, not on
 * this first screen (Sean, 31 Oct).
 *
 * The first screen offers "Build a plan with me" and "Get a first draft" side
 * by side, each saying what you get; "I know what I want to do" and "Choose the
 * workflow yourself" are under "More ways to start" (the client, 4 Nov).
 */

type Step = 'ask' | 'talk' | 'setup';

/** The output format a Book gets when setup suggested none. */
export const BOOK_OUTPUT_FORMAT = 'A book manuscript in continuous prose, chapter by chapter';

function titleFrom(objective: string): string {
  const firstLine = objective.trim().split('\n')[0] ?? '';
  return firstLine.length <= 60 ? firstLine : `${firstLine.slice(0, 57).trimEnd()}…`;
}

/** The id of a workflow designed for this project and not yet saved (24 Oct). */
const DESIGNED = 'designed:';
/** Whether this user keeps "More ways to start" open on the start screen (the key predates the name). */
const FULL_KEY = 'pm.start.full.v1';
/** How much of the ask and the conversation goes to the workflow designer. */
const DESIGN_BRIEF_MAX = 8_000;

/**
 * ": <the error>" for a message that goes on after it. Without its own full
 * stop: "…when the connection is steady.. You can choose…" (28 Oct, phone).
 */
function whyText(e: unknown): string {
  return e instanceof Error && e.message ? `: ${e.message.replace(/[.\s]+$/, '')}` : '';
}

/** The workflow key named in the address, if any (`?workflow=…`): only a key's own characters. */
function askedWorkflowKey(): string | null {
  if (typeof window === 'undefined') return null;
  const key = new URLSearchParams(window.location.search).get('workflow')?.trim() ?? '';
  return /^[a-z][a-z0-9_]{1,60}$/.test(key) ? key : null;
}

export default function NewProjectPage() {
  // Not gated on the session check: that is a network round trip, and the page
  // used to be blank for it — on production long enough to type into nothing
  // (4 Oct). Start stays disabled until the user is known.
  const { user } = useAuth();
  const router = useRouter();
  // Simple unless the user chose advanced (Sean, 18 Oct, email 7).
  const [experience, setExperience] = useExperience();
  const simple = experience === 'simple';
  const t = useT();
  const locale = useLocale();
  const words = useWorkflowWords();

  const [templates, setTemplates] = useState<(WorkflowTemplate & { id: string })[]>([]);
  // The user's presets taken off the list, to put back (Sean, 23 Oct).
  const [removedTemplates, setRemovedTemplates] = useState<(WorkflowTemplate & { id: string })[]>([]);
  const [step, setStep] = useState<Step>('ask');
  // "Choose the workflow yourself" (L-500, the client, 8 Dec: in Simple it left nothing to do): that route shows the
  // workflow list and every field, whatever the experience setting, because choosing them is the point.
  const [choosing, setChoosing] = useState(false);
  // What the start conversation says about Go and accounts follows the person's own
  // settings (17 Nov hand pass: "Go starts on its own" with the switch off, and
  // "Connect an account … so this conversation can read it" with three connected).
  const [goAutostart, setGoAutostart] = useState(true);
  const [accountsConnected, setAccountsConnected] = useState(false);
  useEffect(() => {
    if (!user) return;
    let live = true;
    void loadGoAutostart(user.id).catch(() => true).then((on) => live && setGoAutostart(on));
    void hasConnectedAccount().then((on) => live && setAccountsConnected(on));
    return () => {
      live = false;
    };
  }, [user]);
  // Each step starts at its top (15 Nov, CI): pressing a way in low on the first
  // screen left the next one scrolled past its own Start button.
  useEffect(() => {
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
  }, [step]);
  const [objective, setObjective] = useState('');
  // Client, 21 Oct ("pick your language"): the start screen's conversation and
  // the new project write in this. Someone reading the interface in Spanish
  // writes in Spanish unless they choose otherwise; else the browser's own
  // language when offered.
  const [language, setLanguage] = useState<LanguageCode>('en');
  useEffect(() => {
    setLanguage(startLanguage(getLocale()));
  }, []);
  useEffect(() => {
    setRequestLanguage(language);
    return () => setRequestLanguage('en');
  }, [language]);
  const [templateId, setTemplateId] = useState<string | null>(null);
  /**
   * Facts and requirements the user gave in the front-door conversation and
   * confirmed: recorded as the project's accepted facts when it is created.
   */
  const [initialFacts, setInitialFacts] = useState<NewFact[]>([]);
  /** The conversation the project starts from, kept as its first stage's chat. */
  const [openingChat, setOpeningChat] = useState<Turn[]>([]);
  /** A saved workflow being edited as a copy. */
  const [copying, setCopying] = useState<(WorkflowTemplate & { id: string }) | null>(null);
  const [recommendedKey, setRecommendedKey] = useState<string | null>(null);
  const [workflowReason, setWorkflowReason] = useState('');
  // Keep the workflow designed for this project in the user's list as well (24 Oct).
  const [keepDesigned, setKeepDesigned] = useState(false);
  const [rationale, setRationale] = useState<SetupRationale | null>(null);
  const [draft, setDraft] = useState<SetupDraft>({
    title: '',
    objective: '',
    audience: 'General',
    constraints: '',
    output_format: '',
    context: '',
    mode: 'architect',
  });
  // Held until Start: a project's files are stored under its id (5 Oct, email 8).
  const [startFiles, setStartFiles] = useState<PreparedFile[]>([]);
  // Files still being read (15 Nov): every way to start waits for them.
  const [reading, setReading] = useState<string[] | null>(null);
  // A book-length document becomes the chapters of a project that writes them (15 Nov).
  const [manuscriptOff, setManuscriptOff] = useState(false);
  const startZone = useRef<HTMLDivElement | null>(null);
  const talkZone = useRef<HTMLDivElement | null>(null);
  const [startImages, setStartImages] = useState<StartImage[]>([]);
  // What "Start this" carried from the person's accounts (7 Nov): saved with the
  // project as other people's words; the conversation sees their titles only.
  const [startItems, setStartItems] = useState<ThirdPartyItem[]>([]);
  const dropItem = (index: number) => setStartItems((held) => held.filter((_x, i) => i !== index));
  const material = materialFrom(startFiles, CONTEXT_REQUEST_CHARS);
  /** The ask split into objective and context, with any attached documents' words after it. */
  const withDocuments = (text: string) => {
    const ask = splitAsk(text);
    return { ...ask, context: contextFromDocuments(ask.context, documentsOf(startFiles), INPUT_LIMITS.context).context };
  };
  const [working, setWorking] = useState<null | 'questions' | 'setup' | 'creating'>(null);
  // "More ways to start" (the setup from what you wrote, or choosing the
  // workflow) is one press away and, once opened, stays open for this user —
  // under the key it always had.
  const [showFull, setShowFull] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem(FULL_KEY) === '1') setShowFull(true);
    } catch {
      // Storage blocked: the options start folded.
    }
  }, []);
  const toggleFull = () => {
    setShowFull((open) => {
      try {
        localStorage.setItem(FULL_KEY, open ? '0' : '1');
      } catch {
        // Not remembered; it still opens.
      }
      return !open;
    });
  };
  const [error, setError] = useState<string | null>(null);
  const [createdWithFailures, setCreatedWithFailures] = useState<{ id: string; failed: string[] } | null>(null);
  // Kept apart from `error`: every other action clears that, and a failed
  // workflow list then left "Start" disabled with nothing saying why (4 Oct).
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [loadingTemplates, setLoadingTemplates] = useState(false);

  // U2 (Sean, 7 Oct, email 14): the setup is kept as the user works, and
  // offered back when they return — signing out no longer loses it.
  const [frontDoorState, setFrontDoorState] = useState<FrontDoorState | null>(null);
  const [designerState, setDesignerState] = useState<DesignerState | null>(null);
  /** Remounts the front door and designer with what was restored. */
  const [restoredAt, setRestoredAt] = useState(0);
  const [kept, setKept] = useState<{ data: SetupDraftState; updated_at: string } | null>(null);
  const [draftSaved, setDraftSaved] = useState<DraftSaveState>(null);
  const draftChecked = useRef(false);

  const loadTemplates = useCallback(() => {
    setLoadingTemplates(true);
    setTemplatesError(null);
    // A workflow named in the address (`?workflow=email_outreach`) is offered even before it is
    // listed (26 Nov: Outreach ships over several releases and is tried this way first).
    const asked = askedWorkflowKey();
    Promise.all([listTemplates(), asked ? getLatestTemplate(asked).catch(() => null) : Promise.resolve(null)])
      .then(([list, extra]) => [...list, ...(extra && !list.some((x) => x.key === extra.key) ? [extra] : [])])
      // A workflow designed for this project is not in the list yet: it stays.
      .then((list) => setTemplates((prior) => [...prior.filter((x) => x.id.startsWith(DESIGNED)), ...list]))
      .catch((e) => setTemplatesError(e instanceof Error && e.message ? e.message : tr('start.loadWorkflowsFailed')))
      .finally(() => setLoadingTemplates(false));
    // Only the "put back" list; the start screen works without it.
    listRemovedTemplates().then(setRemovedTemplates).catch(() => setRemovedTemplates([]));
  }, []);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  // An example goal from the empty project list arrives in the URL; it fills the
  // box and nothing more — the user still chooses how to start.
  // 13 Oct (production pass): words typed into the box before the page became
  // interactive were wiped when it did — they are taken from the box first.
  const goalBox = useRef<HTMLTextAreaElement | null>(null);
  // "New project" from a folder's list carries the folder (Sean, 23 Nov). Read when the
  // project is made, not on the first render: reached by a link inside the app, the page
  // renders before the address bar shows its query, and the folder was lost (24 Nov pass).
  const startFolderNow = () => new URLSearchParams(window.location.search).get('folder')?.trim() || null;
  useEffect(() => {
    const typed = goalBox.current?.value ?? '';
    const goal = typed.trim()
      ? typed.slice(0, INPUT_LIMITS.objective)
      : takeStartGoal().slice(0, INPUT_LIMITS.objective) || goalFromSearch(window.location.search, INPUT_LIMITS.objective);
    if (goal) setObjective((current) => current || goal);
    const carried = takeStartItems();
    if (carried.length) setStartItems(carried);
    // Files attached on the projects page come with the words (15 Nov).
    void takeStartFiles().then((handed) => {
      if (handed.length) setStartFiles((current) => [...current, ...handed.filter((h) => !current.some((c) => c.file.name === h.file.name))]);
    });
  }, []);

  // An unfinished setup from an earlier visit: offered, never applied unasked.
  useEffect(() => {
    if (!user || draftChecked.current) return;
    draftChecked.current = true;
    loadSetupDraft(user.id)
      .then((found) => {
        if (found && worthKeeping(found.data)) setKept(found);
      })
      .catch(() => undefined);
  }, [user]);

  const snapshot: SetupDraftState = {
    v: 1, step, objective, draft, templateId, recommendedKey, workflowReason, rationale, initialFacts,
    frontDoor: frontDoorState, designer: designerState,
    attachedNames: [...startFiles.map((f) => f.file.name), ...startImages.map((i) => i.file.name)],
  };
  const snapshotKey = JSON.stringify(snapshot);
  useEffect(() => {
    // Not while an earlier setup is still on offer: saving now would replace it.
    if (!user || kept || !draftChecked.current || working === 'creating') return;
    const state = JSON.parse(snapshotKey) as SetupDraftState;
    if (!worthKeeping(state)) return;
    setDraftSaved('saving');
    const timer = setTimeout(() => {
      saveSetupDraft(user.id, state)
        .then(() => setDraftSaved('saved'))
        .catch(() => setDraftSaved('failed'));
    }, 800);
    return () => clearTimeout(timer);
  }, [snapshotKey, user, kept, working]);

  function restoreKept() {
    if (!kept) return;
    const k = kept.data;
    // The questions had a screen of their own until 31 Oct; they are asked in the conversation now.
    setStep(k.step === 'questions' ? 'talk' : k.step);
    setObjective(k.objective);
    if (k.draft) setDraft(k.draft);
    setTemplateId(k.templateId ?? null);
    setRecommendedKey(k.recommendedKey ?? null);
    setWorkflowReason(k.workflowReason ?? '');
    setRationale(k.rationale ?? null);
    setInitialFacts(k.initialFacts ?? []);
    setFrontDoorState(k.frontDoor ?? null);
    setDesignerState(k.designer ?? null);
    setRestoredAt(Date.now());
    setKept(null);
  }

  function discardKept() {
    if (user) void clearSetupDraft(user.id).catch(() => undefined);
    setKept(null);
  }

  const templateFor = (key: string) => templates.find((t) => t.key === key) ?? null;
  const selected = templates.find((t) => t.id === templateId) ?? null;
  // The setup screen's own values, under names `create` can tell from what it is given.
  const selectedTemplate = selected;
  const setupDraft = draft;
  const factsSoFar = initialFacts;

  // The setup screen with nothing selected: select what was recommended, so
  // the user is not left to find it again. The list can arrive after the
  // recommendation (a retry), or while it was being worked out — then
  // `recommend` read the list as it was at the click, found nothing, and the
  // screen opened with no workflow chosen and Start at the foot (23 Oct, CI).
  if (step === 'setup' && !templateId && templates.length) {
    setTemplateId((templates.find((t) => t.key === (recommendedKey ?? 'book')) ?? templates[0]).id);
  }
  const hasObjective = objective.trim().length > 0;
  // Worked out once per set of files, not on every keystroke: a book is long.
  const manuscript = useMemo(() => {
    const books = documentsOf(startFiles).filter((d) => looksLikeManuscript(d.text));
    const book = books.sort((a, b) => b.text.length - a.text.length)[0];
    return book ? { ...book, chapters: splitChapters(book.text).length } : null;
  }, [startFiles]);
  const documentChars = useMemo(() => documentsOf(startFiles).reduce((n, d) => n + d.text.length, 0), [startFiles]);
  // A paper attached with nothing typed is enough to talk it through (15 Nov:
  // every button stayed grey until something was typed).
  const attachedNames = documentsOf(startFiles).map((d) => d.name);
  const canTalk = hasObjective || attachedNames.length > 0;
  const opening = objective.trim() || (attachedNames.length ? t('start.attachedOnly', { names: attachedNames.join(', ') }) : '');

  /** A recommended setup for the ask (or the conversation's brief), without applying it. */
  async function suggestSetup(given?: { question: string; answer: string }[], from?: { objective: string; material: string; audience?: string; stages?: string[]; approvals?: string[] }) {
    const ask = from?.objective ?? objective;
    const brought = setupMaterial(from?.material ?? '', material, CONTEXT_REQUEST_CHARS);
    // A workflow designed for this work is the default (Sean, 23 Oct: "the
    // default is a custom workflow after answering what you want to do or a
    // conversation"), worked out beside the usual setup. The standard
    // workflow the setup picks stays the fallback and an alternative.
    // The request, not the way in, decides how much process it gets (11 Nov,
    // a client: "the actual request determines the depth and workflow"). A
    // concise one is the one-stage workflow and is not designed; a larger one
    // is designed to its size. A size that cannot be read designs as before.
    const sizing = api.sizeRequest({ description: [ask.trim(), brought].filter(Boolean).join('\n\n').slice(0, 20_000), attached_chars: brought.length }).catch(() => null);
    // What the one-stage route is checked against: the typed request as well as what was attached
    // (28 Nov, Sean's Juniper: "two independently viewable versioned records" was typed, and only
    // attached files were read for several deliverables, L-344).
    const typed = [ask, brought].filter((part) => part.trim()).join('\n\n');
    // The stages the request sets out itself, and the approvals it requires: the workflow keeps them,
    // whatever the request's size (L-400, the client's Cedar Span and Birch Room).
    const stated = from?.stages?.length ? from.stages : statedStages(typed);
    const wanted = from?.approvals?.length ? from.approvals : stated.length ? approvalsFromText(typed, stated) : [];
    const [{ suggestion }, design] = await Promise.all([
      api.generateSetup({
        objective: ask.trim(),
        answers: given?.length ? given.slice(0, 16) : undefined,
        ...(brought ? { material: brought } : {}),
        // A new project has Web access on: its setup may not say there is no web (22 Oct).
        web_access: 'on',
      }),
      // Emails to a list are the Outreach workflow as it stands: nothing is designed for them (26 Nov).
      sizing.then((size) => ((size?.outreach && templateFor('email_outreach')) || (oneStageFor(size, typed) && templateFor('quick')) ? null : designFor(ask, brought, given, designDepth(size) ?? (size?.depth === 'concise' ? 'standard' : undefined), stated, wanted))),
    ]);
    const sized = await sizing;
    const picked = templateFor(suggestion.workflow);
    // A workflow made to be used as it stands wins over a design and the one-stage route: the
    // request's own words (`sized.outreach`) or the setup's pick name it.
    const asIs = (sized?.outreach ? templateFor('email_outreach') : null) ?? (picked?.used_as_is ? picked : null);
    const standard = asIs ?? picked ?? templateFor('single_output');
    const concise = !asIs && oneStageFor(sized, typed) ? templateFor('quick') : undefined;
    const recommended = asIs ?? concise ?? (design || standard);
    const split = withDocuments(ask);
    const suggested: SetupDraft = {
      title: titleFrom(ask),
      objective: split.objective,
      context: split.context,
      // The audience the user stated in the conversation is theirs; a preset
      // the suggester picked ("Student" for an eleven-year-old) is not (12 Oct, Colette).
      audience: from?.audience?.trim() || suggestion.audience || 'General',
      constraints: suggestion.constraints,
      output_format: suggestion.output_format,
      // The suggester's pick is the fallback when PromptMaster chooses per step; a way
      // of thinking the user already picked for every step stays theirs (26 Nov).
      ...(draft.stage_modes === 'project' ? { mode: draft.mode, stage_modes: 'project' as const, auto_mode: suggestion.mode } : { mode: suggestion.mode, auto_mode: suggestion.mode }),
      // What the user pasted as a sample stays theirs, whichever way in they took.
      ...(draft.sample_output?.trim() ? { sample_output: draft.sample_output } : {}),
    };
    if (asIs) {
      const reason = suggestion.workflow === asIs.key ? suggestion.workflow_reason : words.pitch(asIs);
      return { suggestion: { ...suggestion, workflow: asIs.key as typeof suggestion.workflow, workflow_reason: reason }, recommended, standard, design: null, draft: suggested, sizedReason: '' };
    }
    return { suggestion, recommended, standard, design, draft: suggested, sizedReason: concise ? sized?.reason ?? '' : '' };
  }

  /**
   * A workflow designed for this piece of work, ready to start but not yet
   * saved: it is published when the project is made, and only joins the
   * user's list if they ask (Sean, 23 Oct: the presets were "getting
   * outrageous"). Null when the design fails or does not pass the checks
   * every workflow must — the standard recommendation stands then.
   */
  async function designFor(
    ask: string,
    brought: string,
    given?: { question: string; answer: string }[],
    depth?: 'standard' | 'full',
    stages: string[] = [],
    approvals: string[] = []
  ) {
    const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
    // The stages the user set, built in code when the design could not keep them (L-400): never the
    // five-stage Single output in their place.
    const fromStages = () => {
      const template = templateFromDesign(designFromStages(stages, approvals, ask), suffix);
      return validateTemplate(template).length ? null : { ...template, id: `${DESIGNED}${suffix}` };
    };
    try {
      const answers = (given ?? []).map((a) => `${a.question} ${a.answer}`).join('\n');
      const description = [ask.trim(), answers, brought].filter(Boolean).join('\n\n').slice(0, DESIGN_BRIEF_MAX);
      // A new project has Web access on: stages that need current facts search and cite (24 Oct).
      const { workflow } = await api.generateWorkflow({
        description, objective: ask.trim().slice(0, DESIGN_BRIEF_MAX), web_access: 'on', ...(depth ? { depth } : {}),
        ...(stages.length ? { stages, approvals } : {}),
      });
      const template = templateFromDesign(workflow, suffix);
      if (validateTemplate(template).length) return stages.length ? fromStages() : null;
      if (stages.length && !keepsStatedStages(template, stages, approvals)) return fromStages();
      return { ...template, id: `${DESIGNED}${suffix}` };
    } catch {
      return stages.length ? fromStages() : null;
    }
  }

  async function recommend(given?: { question: string; answer: string }[], from?: { objective: string; material: string; audience?: string; stages?: string[]; approvals?: string[] }) {
    setWorking('setup');
    setError(null);
    try {
      const { suggestion, recommended, standard, design, draft: suggested, sizedReason } = await suggestSetup(given, from);
      // The one-stage route chosen by the request's size is the recommendation, said with the size's
      // reason: the banner read "Recommended: Single output" beside a selected Quick answer (28 Nov, L-344).
      const oneStage = !design && recommended?.key === 'quick';
      // One designed workflow at a time: a new recommendation replaces the last.
      setTemplates((prior) => [...(design ? [design] : []), ...prior.filter((x) => !x.id.startsWith(DESIGNED))]);
      setKeepDesigned(false);
      setTemplateId(recommended?.id ?? null);
      setRecommendedKey(design ? design.key : oneStage ? 'quick' : suggestion.workflow);
      setWorkflowReason(
        oneStage && sizedReason
          ? sizedReason
          : design
          // Named from the key, which needs no loaded list: pressed before the
          // workflows had loaded, the raw key "single_output" was shown (24 Oct, CI).
          ? t('start.designedReason', { closest: words.name(standard ?? { key: suggestion.workflow, name: suggestion.workflow }) })
          : suggestion.workflow_reason
      );
      setRationale(suggestion.rationale);
      setDraft(suggested);
      setChoosing(false);
      setStep('setup');
    } catch (e) {
      setError(
        t('start.recommendFailed', { why: whyText(e) })
      );
    } finally {
      setWorking(null);
    }
  }

  /** What the user gave in the conversation, as the project's initial record. */
  function factsFromBrief(brief: DraftBrief, said: string): NewFact[] {
    // A point the brief lists as a requirement is not recorded again as a fact.
    const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9$%]+/g, ' ').trim();
    const required = new Set(brief.requirements.map(norm));
    // What the user did not say is recorded as PromptMaster's assumption (S2b, 18 Oct).
    const origin = (statement: string) => (assumedByModel(statement, said) ? 'model_assumed' as const : 'user_stated' as const);
    return [
      ...brief.requirements.map((statement) => ({ statement, kind: 'requirement' as const, source_kind: 'chat' as const, source_ref: { via: 'front door' }, origin: origin(statement) })),
      ...brief.evidence
        .filter((statement) => !required.has(norm(statement)))
        .map((statement) => ({ statement, kind: 'fact' as const, source_kind: 'chat' as const, source_ref: { via: 'front door' }, origin: origin(statement) })),
    ];
  }

  /** "Review the setup first": the brief becomes the setup screen, and its facts the initial record. */
  function fromConversation(brief: DraftBrief, transcript: string, said: string, turns: Turn[]) {
    setObjective(brief.objective);
    setInitialFacts(factsFromBrief(brief, said));
    setOpeningChat(turns);
    void recommend(undefined, conversationMaterial(brief, said));
  }

  /**
   * "Make it a project" (14 Oct call: start like a normal chat, then "shift
   * over at one point to more of a project level"). One press: the setup is
   * recommended from the conversation and the project made with it, the
   * conversation coming along as the first stage's chat. The setup screen is
   * still there under "Review the setup first".
   */
  async function makeFromConversation(brief: DraftBrief, transcript: string, said: string, turns: Turn[]) {
    if (!user || working) return;
    setWorking('setup');
    setError(null);
    try {
      const { recommended, draft: suggested } = await suggestSetup(undefined, conversationMaterial(brief, said));
      if (!recommended) throw new Error('No workflow is available');
      setWorking(null);
      await create({ template: recommended, draft: suggested, facts: factsFromBrief(brief, said), chat: turns });
    } catch (e) {
      setError(t('start.setUpFailed', { why: whyText(e) }));
      setWorking(null);
    }
  }

  /** Take a preset off the list; projects that use it keep it (Sean, 23 Oct). */
  async function removePreset(template: WorkflowTemplate & { id: string }) {
    setError(null);
    if (template.id.startsWith(DESIGNED)) {
      // Not saved anywhere yet: it just goes, and a standard workflow is selected.
      const left = templates.filter((x) => x.id !== template.id);
      setTemplates(left);
      setRecommendedKey(null);
      setWorkflowReason('');
      if (templateId === template.id) setTemplateId((left.find((x) => x.key === 'single_output') ?? left[0])?.id ?? null);
      return;
    }
    try {
      await setTemplateRemoved(template.key, true);
      const left = templates.filter((x) => x.key !== template.key);
      setTemplates(left);
      setRemovedTemplates((prior) => [template, ...prior.filter((x) => x.key !== template.key)]);
      if (templateId === template.id) {
        setTemplateId((left.find((x) => x.key === (recommendedKey ?? 'single_output')) ?? left.find((x) => x.key === 'single_output') ?? left[0])?.id ?? null);
      }
    } catch (e) {
      setError(t('start.removePresetFailed', { why: whyText(e) }));
    }
  }

  async function restorePreset(template: WorkflowTemplate & { id: string }) {
    setError(null);
    try {
      await setTemplateRemoved(template.key, false);
      setRemovedTemplates((prior) => prior.filter((x) => x.key !== template.key));
      setTemplates((prior) => [...prior.filter((x) => x.key !== template.key), template]);
    } catch (e) {
      setError(t('start.removePresetFailed', { why: whyText(e) }));
    }
  }

  /**
   * The answer first (Sean, 26 Oct: "You type what you want and get an answer
   * or draft up front, without having to go through all the stages first").
   * A Quick answer project, made at once; its one stage is drafted as it
   * opens, and "Take this into the full process" builds on it later.
   *
   * Emails to a list are the Outreach workflow on this route too (27 Nov pass: "Get a first
   * draft" made a one-stage answer of them, which can neither find nor send anyone). Only the
   * request's words are read for that, so the answer is not held up by a model.
   */
  async function quickStart() {
    const quick = templateFor('quick');
    if (!quick || !hasObjective || working !== null) return;
    setError(null);
    setWorking('creating');
    const outreach = templateFor('email_outreach');
    const sized = outreach
      ? await api.sizeRequest({ description: objective.trim().slice(0, 20_000), rule_only: true }).catch(() => null)
      : null;
    setWorking(null);
    void create({
      template: sized?.outreach && outreach ? outreach : quick,
      draft: { ...draft, title: titleFrom(objective), audience: '', constraints: '', output_format: '', ...withDocuments(objective) },
      facts: [],
      chat: [],
    });
  }

  function chooseYourself() {
    setTemplateId(templateFor(askedWorkflowKey() ?? 'book')?.id ?? templateFor('book')?.id ?? templates[0]?.id ?? null);
    setRecommendedKey(null);
    setWorkflowReason('');
    setRationale(null);
    setDraft((d) => ({ ...d, title: titleFrom(objective), ...withDocuments(objective) }));
    setChoosing(true);
    setStep('setup');
  }

  function handleCreate() {
    if (working || createdWithFailures) return;
    void create();
  }

  /** Make the project: from the setup screen, or with what the conversation produced. */
  async function create(given?: { template: WorkflowTemplate & { id: string }; draft: SetupDraft; facts: NewFact[]; chat: Turn[] }) {
    let selected = given?.template ?? selectedTemplate;
    const draft = given?.draft ?? setupDraft;
    const initialFacts = given?.facts ?? factsSoFar;
    const chat = given?.chat ?? openingChat;
    if (!user || !selected || createdWithFailures) return;
    setWorking('creating');
    setError(null);
    let createdId: string | null = null;
    try {
      // A workflow designed for this project is saved now, for the project to
      // pin — off the user's list unless they chose to keep it there.
      if (selected.id.startsWith(DESIGNED)) {
        const { id: _unsaved, ...template } = selected;
        void _unsaved;
        selected = await publishUserTemplate(template, user.id, { listed: !given && keepDesigned });
      }
      // The manuscript goes in as the chapters, and the context keeps a note in its
      // place, so every chapter call does not carry the whole book again (15 Nov).
      const asChapters = !manuscriptOff && manuscript && takesManuscript(selected) ? manuscript : null;
      const chapters = asChapters ? splitChapters(asChapters.text) : [];
      const block = asChapters ? `### From ${asChapters.name}\n\n${asChapters.text}` : '';
      const context = asChapters && draft.context.includes(block)
        ? draft.context.replace(block, manuscriptNote(asChapters.name, chapters.length, asChapters.text.length))
        : draft.context;
      const project = await createProject(
        {
          title: draft.title.trim() || titleFrom(draft.objective) || 'Untitled project',
          objective: draft.objective.trim(),
          audience: draft.audience.trim() || 'General',
          constraints: draft.constraints.trim(),
          context: context.trim(),
          ...(draft.sample_output?.trim() ? { sample_output: draft.sample_output.trim() } : {}),
          // A book's deliverable is prose. Left empty, every chapter prompt
          // read "Output format: (none)" and the mode's structural habits
          // filled the gap (2 Oct: "it really wants to make outlines").
          // Not when the objective names another form (13 Oct): a screenplay is not a book manuscript.
          output_format: draft.output_format.trim() || (selected.key === 'book' && !formOf({ objective: draft.objective, constraints: draft.constraints }) ? BOOK_OUTPUT_FORMAT : ''),
          mode: draft.mode,
          ...(draft.stage_modes === 'project' ? { stage_modes: 'project' as const } : {}),
          workflow: selected.key,
          language,
          // Started from a folder: filed there, under its rules from the first stage (Sean, 23 Nov).
          ...(startFolderNow() ? { folder_id: startFolderNow() } : {}),
        },
        user.id
      );
      createdId = project.id;

      // Pin the exact template version, so a later revision cannot reshape a
      // project that is already under way.
      const { createClient } = await import('@/lib/supabase/client');
      const { error: pinError } = await createClient()
        .from('projects')
        .update({
          workflow_template_id: selected.id,
          stage: selected.stages[0]?.id ?? '',
          // What the start conversation read from the person's accounts comes along too (17 Nov).
          ...(startItems.length || itemsRead(chat).length ? { third_party: mergeThirdParty(startItems, itemsRead(chat)).items } : {}),
        })
        .eq('id', project.id);
      if (pinError) throw pinError;

      await createArtifact(project.id, user.id, 'output', 'Output');
      if (asChapters && chapters.length) await importManuscript(project, selected, chapters, asChapters.name);
      await appendWorkflowEvent(project.id, user.id, {
        type: 'project_created',
        stage_id: selected.stages[0]?.id ?? '',
      });

      // What was attached before the project existed. The project is made
      // by now, so a file that will not store is reported, not a reason to
      // take the project back out (6 Oct, email 9): its text is already in
      // the context, and the file can be added again on the first stage.
      const failed: string[] = [];
      for (const { file, preview, textOnly } of startFiles) {
        // Too large to store (15 Nov): its words are already in the context.
        if (textOnly) continue;
        try {
          await attachProjectFile(project, file, preview);
        } catch (e) {
          failed.push(`${file.name} (${errorMessage(e) || 'not stored'})`);
        }
      }
      for (const { file, caption } of startImages) {
        let width = 0;
        let height = 0;
        try {
          const bitmap = await createImageBitmap(file);
          width = bitmap.width;
          height = bitmap.height;
          bitmap.close();
        } catch {
          // Stored all the same; its size is just unknown.
        }
        try {
          await attachProjectFile(project, file, imagePreview(file.name, caption, width, height));
        } catch (e) {
          failed.push(`${file.name} (${errorMessage(e) || 'not stored'})`);
        }
      }
      // What its searches found (22 Oct), saved in the order the conversation
      // cited it, so [S1] in the carried-over chat is [S1] under Web sources.
      let found: ProjectSource[] = [];
      // "Ask me questions" searches are turns of the conversation too (31 Oct).
      const searches = chat.flatMap((t) => (t.web ? [t.web] : []));
      for (const web of searches) {
        if (!web.sources.length) continue;
        try {
          found = [...found, ...(await saveSources({ ...project, sources: found }, web.sources, { query: web.query, stageId: selected.stages[0]?.id ?? null }))];
        } catch (e) {
          failed.push(`web sources found for “${web.query}” (${errorMessage(e) || 'not stored'})`);
        }
      }
      // What the user confirmed in the front door is the project's initial record.
      if (initialFacts.length) await recordFacts(project, initialFacts);
      // The conversation it started from comes along, as the first stage's
      // chat (14 Oct call): the user carries on talking where they were.
      const firstStage = selected.stages[0]?.id;
      if (firstStage) {
        for (const t of chat) {
          await saveStageChatMessage({
            project_id: project.id,
            stage_id: firstStage,
            // The stage's first version is 1; the backend refuses a 0.
            iteration_number: 1,
            role: t.role,
            content: t.draft ? `${t.content}\n\n${t.draft}` : t.content,
            mode: 'discuss',
          }).catch(() => undefined);
        }
      }
      // A file that would not store is reported after the facts and the
      // conversation are saved (15 Nov): reported before, they were lost, and
      // Start stayed dead for the project that had been made.
      if (failed.length) {
        setCreatedWithFailures({ id: project.id, failed });
        setWorking(null);
        return;
      }
      await clearSetupDraft(user.id).catch(() => undefined);
      // 17 Nov (Sean): Go starts by itself once the project is made, unless the person turned
      // it off in Settings. Not the one-stage quick route: it drafts and checks itself.
      // As ticked beside Start or "Make it a project" (L-436), which is the saved default as loaded on arrival.
      const goStarts = selected.stages.length > 1 && !isQuickAnswer(selected) && goAutostart;
      router.push(`/projects/${project.id}${goStarts ? '?go=start' : ''}`);
    } catch (e) {
      // Four writes, not one transaction: a failure part-way left a project
      // with no workflow pinned and no history, and pressing Start again made
      // a second one. Take the half-made one back out, so a retry starts clean.
      if (createdId) await hardDeleteProject(createdId).catch(() => undefined);
      const reason = errorMessage(e) || t('start.createFailed');
      setError(t('start.nothingCreated', { reason }));
      setWorking(null);
    }
  }


  const busyLabel =
    working === 'questions' ? t('start.thinkingQuestions') : working === 'setup' ? t('start.workingSetup') : null;

  // With a recommendation the user can start from the top; choosing the
  // workflow yourself still ends the form with Start (Harold, via Sean, 9 Oct).
  const simpleCard = simple && !choosing;
  const startAtTop = simpleCard || (Boolean(recommendedKey) && selected?.key === recommendedKey);
  const linkNote = sourceAccessNote(objective);
  // Which setup is on, said as a switch with both sides showing (Sean, 23 Oct,
  // email 8: "I cannot tell if I am on simple setup or advanced setup … the
  // simple setup next to the choose the workflow yourself seems like it's part
  // of the same thing"). It was a link that named the other mode.
  const experienceSwitch = (
    <div role="radiogroup" aria-label={t('start.setupMode')} className="inline-flex items-center gap-2 text-label text-[var(--on-surface-variant)]">
      <span>{t('start.setupMode')}</span>
      <span className="inline-flex rounded-lg bg-[var(--surface-container-high)] p-0.5">
        {(['simple', 'advanced'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={experience === mode}
            title={mode === 'simple' ? t('start.modeSimpleNote') : t('start.modeAdvancedNote')}
            onClick={() => setExperience(mode)}
            className={`rounded-md px-3 py-1 transition-colors ${
              experience === mode
                ? 'bg-[var(--surface-container-lowest)] font-semibold text-[var(--on-surface)] shadow-[0_1px_2px_rgba(25,28,30,0.08)]'
                : 'hover:text-[var(--on-surface)]'
            }`}
          >
            {mode === 'simple' ? t('start.modeSimple') : t('start.modeAdvanced')}
          </button>
        ))}
      </span>
    </div>
  );
  const startButton = (
    <div className="flex flex-col items-start gap-1">
    <button
      onClick={() => void handleCreate()}
      disabled={!selected || working !== null || !user || !draft.objective.trim() || createdWithFailures !== null}
      className="rounded-xl bg-[var(--pm-primary)] px-6 py-3 text-title text-[var(--on-primary)] transition-opacity hover:opacity-90 disabled:opacity-40"
    >
      {working === 'creating' ? t('start.creating') : selected ? t('start.startNamed', { name: words.name(selected) }) : t('start.startProject')}
    </button>
    {/* What Start still needs, said beside it rather than left as a greyed button (L-500). */}
    {user && working === null && (!selected || !draft.objective.trim()) && (
      <p data-start-needs className="text-label text-[var(--on-surface-variant)]">
        {!selected ? t('start.needsWorkflow') : t('start.needsObjective')}
      </p>
    )}
    {user && selected && selected.stages.length > 1 && !isQuickAnswer(selected) && <GoAutostartCheck userId={user.id} on={goAutostart} onChange={setGoAutostart} />}
    </div>
  );

  return (
    <main className="mx-auto max-w-[860px] px-6 pt-14 pb-40">
      {/* pb-40: room below the last options, so they scroll clear of the beta notice on a short screen (24 Oct). */}
      <div className="mb-10 flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/projects"
          className="inline-flex items-center gap-1.5 text-body text-[var(--on-surface-variant)] transition-colors hover:text-[var(--on-surface)]"
        >
          <span className="material-symbols-outlined rtl:-scale-x-100 text-[18px]">arrow_back</span>
          {t('start.projects')}
        </Link>
        <label className="inline-flex items-center gap-2 text-label text-[var(--on-surface-variant)]">
          <span className="material-symbols-outlined text-[18px]" aria-hidden>translate</span>
          {t('start.writesIn')}
          <select
            aria-label={t('start.writesInLabel')}
            value={language}
            onChange={(e) => setLanguage(resolveLanguage(e.target.value))}
            className="rounded-lg bg-[var(--surface-container-low)] px-3 py-1.5 text-label text-[var(--on-surface)] outline-none focus:ring-2 focus:ring-[var(--pm-primary)]/40"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.code === 'en' ? l.name : l.own}</option>
            ))}
          </select>
        </label>
        {/* For a demo in pink, without opening the account menu (Sean, 22 Oct). */}
        <ColourMenu />
      </div>

      {/* 13 Oct (production pass): an unfinished setup found after the page
          loaded pushed the goal box down under the user's click. On the first
          step it sits below the start buttons, where it moves nothing. */}
      {kept && step !== 'ask' && (
        <div role="region" aria-label={t('start.unfinished')} className="mb-6 rounded-xl bg-[var(--surface-container-high)] px-5 py-4 text-body text-[var(--on-surface)]">
          <p>{describeDraft(kept.data, kept.updated_at)}</p>
          {(kept.data.attachedNames?.length ?? 0) > 0 && (
            <p className="mt-1 text-label text-[var(--on-surface-variant)]">
              {t('start.filesNotKept', { count: kept.data.attachedNames!.length, names: kept.data.attachedNames!.join(', ') })}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button onClick={restoreKept} className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-label font-semibold text-[var(--on-primary)]">
              {t('start.continueDraft')}
            </button>
            <button onClick={discardKept} className="rounded-lg px-4 py-2 text-label text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-highest)]">
              {t('start.discardDraft')}
            </button>
          </div>
        </div>
      )}

      <DraftStatus state={kept ? null : draftSaved} />

      {error && (
        <div role="alert" className="mb-6 rounded-xl bg-[var(--error-container)] px-4 py-3 text-body text-[var(--on-error-container)]">
          {error}
        </div>
      )}

      {createdWithFailures && (
        <div role="alert" className="mb-6 rounded-xl bg-[var(--error-container)] px-4 py-3 text-body text-[var(--on-error-container)]">
          <p>
            {t('start.createdWithFailures', { count: createdWithFailures.failed.length, files: createdWithFailures.failed.join('; ') })}
          </p>
          <Link href={`/projects/${createdWithFailures.id}`} className="mt-2 inline-block font-medium underline">
            {t('start.openProject')}
          </Link>
        </div>
      )}

      {templatesError && (
        <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--error-container)] px-4 py-3 text-body text-[var(--on-error-container)]">
          <span>{t('start.templatesFailed', { reason: templatesError })}</span>
          <button
            type="button"
            onClick={loadTemplates}
            disabled={loadingTemplates}
            className="rounded-lg bg-[var(--surface-container-lowest)] px-3 py-1.5 text-label text-[var(--on-surface)] disabled:opacity-60"
          >
            {loadingTemplates ? t('start.retrying') : t('start.retry')}
          </button>
        </div>
      )}

      {step === 'ask' && (
        <>
          <div className="mb-4 flex justify-end">{experienceSwitch}</div>
          {/* One question in both setups: it is the same question (email 8). */}
          <h1 className="text-display text-[var(--on-surface)]">{t('start.title')}</h1>
          <p className="mt-3 text-body text-[var(--on-surface-variant)]">
            {simple
              ? `${t('start.introSimple')} ${t('setup.doesTheWork')}`
              : t('start.intro')}
          </p>

          <div ref={startZone} className="mt-8 rounded-2xl bg-[var(--surface-container-lowest)] px-6 py-5 shadow-[0_1px_2px_rgba(25,28,30,0.04)]">
            <AutoGrowTextarea
              ref={goalBox}
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && hasObjective && working === null && reading === null) {
                  e.preventDefault();
                  void quickStart();
                }
              }}
              rows={3}
              autoFocus
              aria-label={t('start.title')}
              placeholder={t('start.placeholder')}
              className="w-full bg-transparent text-title leading-relaxed text-[var(--on-surface)] outline-none placeholder:text-[var(--outline)]"
            />
            <LimitCounter length={objective.length} limit={INPUT_LIMITS.objective} />
            <StartAttachments
              files={startFiles}
              images={startImages}
              onFiles={setStartFiles}
              onImages={setStartImages}
              disabled={working !== null}
              zone={startZone}
              onReading={setReading}
            />
            <CarriedItems items={startItems} onRemove={dropItem} disabled={working !== null} />
            <Link
              href="/projects/from-accounts"
              className="mt-2 inline-flex items-center gap-1 text-label font-medium text-[var(--pm-primary)] hover:underline"
            >
              <span aria-hidden className="material-symbols-outlined text-[16px]">link</span>
              {t('conn.entry')}
            </Link>
            {documentsCut(startFiles, INPUT_LIMITS.context).length > 0 && (
              <p role="note" data-start-cut className="mt-2 text-label text-[var(--on-surface-variant)]">
                {t('start.docCut', { names: documentsCut(startFiles, INPUT_LIMITS.context).join(', ') })}
              </p>
            )}
            {documentChars > CONTEXT_REQUEST_CHARS && (
              <p role="note" data-start-kept className="mt-2 text-label text-[var(--on-surface-variant)]">
                {t('start.docKept', { count: formatNumber(Math.min(documentChars, INPUT_LIMITS.context), locale) })}
              </p>
            )}
            {manuscript && (
              <label data-start-manuscript className="mt-2 flex items-start gap-2 text-label text-[var(--on-surface)]">
                <input
                  type="checkbox"
                  checked={!manuscriptOff}
                  onChange={(e) => setManuscriptOff(!e.target.checked)}
                  disabled={working !== null}
                  className="mt-0.5"
                />
                <span>{t('start.asManuscript', { name: manuscript.name, count: manuscript.chapters })}</span>
              </label>
            )}
            <div className="mt-3">
              <SampleField value={draft.sample_output ?? ''} onChange={(v) => setDraft((d) => ({ ...d, sample_output: v }))} disabled={working !== null} />
            </div>
            {/* The backend opens no link; say so before any work rests on one (email 7). */}
            {linkNote && (
              <p role="note" aria-label={t('start.links')} className="mt-3 flex gap-1.5 text-label text-[var(--pm-tertiary)]">
                <span aria-hidden className="material-symbols-outlined text-[16px]">link_off</span>
                {linkNote}
              </p>
            )}
          </div>

          {/* Two ways in, each saying what you get (the client, 4 Nov): the
              conversation has the stronger look because talking it through is
              what people should discover, and the quick route stays beside it.
              The other two ways in are under "More ways to start". */}
          <p className="mt-4 text-body text-[var(--on-surface-variant)]">{t('start.eitherWay')}</p>
          {reading && (
            <p role="status" data-start-reading className="mt-2 text-body text-[var(--on-surface)]">
              {t('start.readingWait', { names: reading.join(', ') })}
            </p>
          )}
          {!reading && !hasObjective && attachedNames.length > 0 && (
            <p role="note" data-start-say className="mt-2 text-label text-[var(--on-surface-variant)]">{t('start.sayWhatToDo')}</p>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <button
              onClick={() => { setError(null); setStep('talk'); }}
              disabled={!canTalk || working !== null || reading !== null}
              className="rounded-2xl bg-[var(--pm-primary)] px-6 py-4 text-start text-[var(--on-primary)] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <span className="flex items-center justify-between gap-2 text-title">
                {t('start.startConversation')}
                <span aria-hidden className="material-symbols-outlined text-[20px]">forum</span>
              </span>
              <span className="mt-1 block text-label opacity-90">{t('start.conversationNote')}</span>
            </button>
            <button
              onClick={() => void quickStart()}
              disabled={!hasObjective || working !== null || reading !== null || !user || !templateFor('quick')}
              className="rounded-2xl bg-[var(--surface-container-high)] px-6 py-4 text-start text-[var(--on-surface)] transition-colors hover:bg-[var(--surface-container-highest)] disabled:opacity-40"
            >
              <span className="flex items-center justify-between gap-2 text-title">
                {working === 'creating' ? t('start.creating') : t('start.quickAnswer')}
                <span aria-hidden className="material-symbols-outlined text-[20px]">arrow_upward</span>
              </span>
              <span className="mt-1 block text-label text-[var(--on-surface-variant)]">{t('start.quickNote')}</span>
            </button>
          </div>
          {/* 4 Nov: the sign that work had started was far below the button pressed. */}
          {working === 'creating' && (
            <p role="status" data-start-status className="mt-2 flex items-center justify-end gap-2 text-body text-[var(--on-surface)]">
              <span aria-hidden className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--pm-primary)] border-t-transparent" />
              {t('start.creatingNow')}
            </p>
          )}

          {/* The menu (the client's call, 4 Nov): always available, where the two
              buttons above wait for words in the box. */}
          <PromptyHelp place="start" />
          <section aria-label={t('ex.startFrom')} className="mt-8">
            <h2 className="text-label uppercase tracking-wider text-[var(--on-surface-variant)]">{t('ex.startFrom')}</h2>
            <div className="mt-3">
              <ExampleCards compact />
            </div>
            <div className="mt-3">
              <MyPresetsButton userId={user?.id ?? null} />
            </div>
          </section>

          <button
            type="button"
            onClick={toggleFull}
            aria-expanded={showFull}
            aria-controls="advanced-ways"
            className="mt-8 inline-flex items-center gap-1.5 text-body font-medium text-[var(--pm-primary)] hover:underline"
          >
            <span aria-hidden className="material-symbols-outlined text-[18px]">{showFull ? 'expand_less' : 'expand_more'}</span>
            {showFull ? t('start.advancedHide') : t('start.advanced')}
          </button>
          {showFull && (
            <div id="advanced-ways" className="mt-3">
              <p className="text-label text-[var(--on-surface-variant)]">{t('start.advancedNote')}</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <button
                  onClick={() => void recommend()}
                  disabled={!hasObjective || working !== null || reading !== null}
                  className="rounded-2xl bg-[var(--surface-container-high)] px-6 py-4 text-start text-[var(--on-surface)] transition-colors hover:bg-[var(--surface-container-highest)] disabled:opacity-40"
                >
                  <span className="block text-title">{simple ? t('start.setItUp') : t('start.know')}</span>
                  <span className="mt-1 block text-label text-[var(--on-surface-variant)]">{simple ? t('start.setItUpNote') : t('start.knowNote')}</span>
                </button>
                {/* A way in of its own, in both setups — not a link beside the setup switch (email 8). */}
                <button
                  onClick={chooseYourself}
                  disabled={templates.length === 0 || working !== null}
                  className="rounded-2xl bg-[var(--surface-container-high)] px-6 py-4 text-start text-[var(--on-surface)] transition-colors hover:bg-[var(--surface-container-highest)] disabled:opacity-40"
                >
                  <span className="block text-title">{t('start.chooseYourself')}</span>
                  <span className="mt-1 block text-label text-[var(--on-surface-variant)]">{t('start.chooseNote')}</span>
                </button>
              </div>
            </div>
          )}

          {busyLabel && (
            <p role="status" className="mt-4 text-body text-[var(--on-surface-variant)]">
              {busyLabel}
            </p>
          )}

          {kept && (
        <div role="region" aria-label={t('start.unfinished')} className="mt-6 rounded-xl bg-[var(--surface-container-high)] px-5 py-4 text-body text-[var(--on-surface)]">
          <p>{describeDraft(kept.data, kept.updated_at)}</p>
          {(kept.data.attachedNames?.length ?? 0) > 0 && (
            <p className="mt-1 text-label text-[var(--on-surface-variant)]">
              {t('start.filesNotKept', { count: kept.data.attachedNames!.length, names: kept.data.attachedNames!.join(', ') })}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button onClick={restoreKept} className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-label font-semibold text-[var(--on-primary)]">
              {t('start.continueDraft')}
            </button>
            <button onClick={discardKept} className="rounded-lg px-4 py-2 text-label text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-highest)]">
              {t('start.discardDraft')}
            </button>
          </div>
        </div>
          )}

        </>
      )}

      {step === 'talk' && (
        <>
          <h1 className="sr-only">{t('start.talkTitle')}</h1>
          <div ref={talkZone}>
          <FrontDoor
            key={`fd-${restoredAt}`}
            opening={opening}
            onReady={(brief, transcript, said, turns) => void makeFromConversation(brief, transcript, said, turns)}
            onReview={fromConversation}
            onBack={() => setStep('ask')}
            maxQuestions={simple ? SIMPLE_GUIDE_QUESTIONS : undefined}
            foldWhy={simple}
            initialState={frontDoorState}
            onStateChange={setFrontDoorState}
            material={material}
            carried={startItems}
            goStarts={goAutostart}
            goStartsFor={user ? { userId: user.id, onChange: setGoAutostart } : undefined}
            busyLabel={
              working === 'setup' ? t('start.workingTheSetup')
                : working === 'creating' ? t('start.creatingProject')
                  : reading ? t('start.readingWait', { names: reading.join(', ') })
                    : null
            }
            attach={
              <>
                <StartAttachments
                  files={startFiles}
                  images={startImages}
                  onFiles={setStartFiles}
                  onImages={setStartImages}
                  disabled={working !== null}
                  zone={talkZone}
                  onReading={setReading}
                />
                <CarriedItems items={startItems} onRemove={dropItem} disabled={working !== null} />
                {/* 17 Nov (Sean): connecting an account from the conversation too, not only the first screen. */}
                <Link
                  href="/projects/settings"
                  data-connect-from-conversation
                  className="mt-2 inline-flex items-center gap-1 text-label font-medium text-[var(--pm-primary)] hover:underline"
                >
                  <span aria-hidden className="material-symbols-outlined text-[16px]">link</span>
                  {accountsConnected ? t('door.connectAnother') : t('door.connectAccount')}
                </Link>
              </>
            }
          />
          </div>
        </>
      )}

      {step === 'setup' && (
        <>
          <h1 className="text-display text-[var(--on-surface)]">{t('start.setupTitle')}</h1>
          <p className="mt-3 mb-8 text-body text-[var(--on-surface-variant)]">
            {simpleCard
              ? t('start.setupSimple')
              : recommendedKey
              ? t('start.setupRecommended')
              : t('start.setupChoose')}
          </p>
          <SetupCard
            simple={simpleCard}
            start={startAtTop ? startButton : undefined}
            templates={templates}
            templateId={templateId}
            onSelectTemplate={setTemplateId}
            workflowReason={workflowReason}
            recommendedKey={recommendedKey}
            draft={draft}
            rationale={rationale}
            onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
            onRemoveTemplate={(x) => void removePreset(x)}
            designer={
              <>
                <RemovedWorkflows templates={removedTemplates} onRestore={(x) => void restorePreset(x)} />
                {selected?.id.startsWith(DESIGNED) && (
                  <label className="mt-3 flex items-center gap-2 text-body text-[var(--on-surface)]">
                    <input
                      type="checkbox"
                      checked={keepDesigned}
                      onChange={(e) => setKeepDesigned(e.target.checked)}
                      className="h-4 w-4 accent-[var(--pm-primary)]"
                    />
                    {t('start.keepDesigned')}
                  </label>
                )}
                {/* A saved workflow of the user's own can be edited as a copy (6 Oct, email 11). */}
                {selected?.key.startsWith('custom_') && copying?.id !== selected.id && (
                  <button
                    type="button"
                    onClick={() => setCopying(selected)}
                    className="mt-3 me-4 inline-flex items-center gap-1.5 text-body text-[var(--pm-primary)] hover:underline"
                  >
                    <span aria-hidden className="material-symbols-outlined text-[18px]">edit</span>
                    {t('start.editCopy', { name: selected.name })}
                  </button>
                )}
                <CustomWorkflowDesigner
                  key={`${copying?.id ?? 'new'}-${restoredAt}`}
                  initialState={copying ? null : designerState}
                  onStateChange={copying ? undefined : setDesignerState}
                  objective={draft.objective}
                  ownerId={user?.id ?? null}
                  initial={copying ? designFromTemplate(copying) : null}
                  onPublished={(t) => {
                    // Saved from the designer: it replaces the unsaved design it may have started from.
                    setTemplates((prior) => [...prior.filter((x) => !x.id.startsWith(DESIGNED)), t]);
                    setTemplateId(t.id);
                    setCopying(null);
                  }}
                />
              </>
            }
          />
          {initialFacts.length > 0 && (
            <section aria-label={t('start.initialFacts')} className="mt-8 rounded-2xl bg-[var(--surface-container-low)] px-5 py-4">
              <p className="text-title text-[var(--on-surface)]">{t('start.factsTitle')}</p>
              <p className="mt-1 text-label text-[var(--on-surface-variant)]">{t('start.factsNote')}</p>
              <ul className="mt-2 list-disc ps-5 text-label text-[var(--on-surface)]">
                {initialFacts.map((f) => (
                  <li key={f.statement}>
                    {f.kind === 'requirement' ? <span className="font-semibold">{t('start.requirement')} </span> : null}
                    {f.statement}
                    {f.origin === 'model_assumed' && <span className="ms-1 text-[var(--on-surface-variant)]">{t('start.assumed')}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="mt-10 flex items-center gap-3">
            {!startAtTop && startButton}
            <button
              onClick={() => setStep('ask')}
              className="px-3 py-3 text-body text-[var(--on-surface-variant)] hover:text-[var(--on-surface)]"
            >
              {t('start.back')}
            </button>
            <span className="ms-auto">{experienceSwitch}</span>
          </div>
        </>
      )}
    </main>
  );
}
