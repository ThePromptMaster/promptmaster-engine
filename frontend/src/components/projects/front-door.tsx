'use client';

import { CONTEXT_REQUEST_CHARS } from '@/lib/data/context-for-request';
import { setupMaterial } from '@/lib/data/attachments';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { api } from '@/lib/api/client';
import { AutoGrowTextarea } from '@/components/shared/auto-grow-textarea';
import { INPUT_LIMITS } from '@/lib/projects/input-limits';
import { MarkdownOutput } from '@/components/shared/markdown-output';
import type { NewSource } from '@/lib/supabase/sources';
import { useT } from '@/lib/i18n/i18n-provider';
import type { MessageKey } from '@/lib/i18n/messages/en';
import type { GuideQuestion, ThirdPartyItem } from '@/types';
import { titlesOnly } from '@/lib/connections/items';
import { GuideQuestionCard } from './guide-question-card';
import { GoAutostartCheck } from './go-autostart-check';

export interface DraftBrief {
  objective: string;
  audience: string;
  requirements: string[];
  evidence: string[];
  deliverables: string[];
  stages: string[];
  approvals: string[];
}

export const EMPTY_BRIEF: DraftBrief = { objective: '', audience: '', requirements: [], evidence: [], deliverables: [], stages: [], approvals: [] };

/** The outline's parts, as the backend names them. */
export type BriefField = keyof DraftBrief;

/**
 * A turn; an assistant turn may carry a piece of writing to use as it stands
 * (10 Oct, email 1), or be a question from "Ask me questions" (31 Oct), whose
 * answer is the user turn after it.
 */
export type Turn = {
  role: 'user' | 'assistant';
  content: string;
  draft?: string;
  web?: FrontDoorSearch;
  /** What this reply read from the person's connected accounts (17 Nov). */
  accounts?: { query: string; items: ThirdPartyItem[]; note?: string };
  question?: GuideQuestion;
  /** The question was skipped: no answer follows it. */
  skipped?: boolean;
  /** What the user might say next (8 Dec, Sean: "a suggestion of what the next prompt could be"): offered, never sent for them. */
  next?: string[];
};

/**
 * A part of a suggested message only the user can fill in, as "[date]". Up to 80 characters: on prod (8 Dec) a
 * 43-character "[mantenemos las fechas / las cambiamos a ...]" was neither selected nor held back from Send.
 */
const PLACEHOLDER = /\[[^\]\n]{1,80}\]/g;

/** The placeholders of a suggestion still standing in what is about to be sent. */
export function unfilledPlaceholders(suggestion: string | null, text: string): string[] {
  if (!suggestion) return [];
  return [...new Set(suggestion.match(PLACEHOLDER) ?? [])].filter((p) => text.includes(p));
}

/** The "Ask me questions" questions so far, each with its answer ('' when skipped or not yet answered). */
export function questionsAsked(turns: readonly Turn[]): { question: string; answer: string }[] {
  return turns.flatMap((t, i) => {
    if (!t.question) return [];
    const next = turns[i + 1];
    return [{ question: t.question.question, answer: !t.skipped && next?.role === 'user' ? next.content : '' }];
  });
}

/** How much of the conversation the next question reads, from its end. */
const QUESTION_CONTEXT_CHARS = 10_000;

/** A search a reply made (22 Oct): what for, and what it found that is new to the conversation. */
export interface FrontDoorSearch {
  query: string;
  sources: NewSource[];
  /** Set when the search failed and the reply was made without it. */
  note?: string;
}

/**
 * Every source the conversation's searches found, in the order they are cited
 * ([S1], [S2], …): sent with each turn, and saved to the project when it is made.
 */
export function sourcesFound(turns: readonly Turn[]): NewSource[] {
  return turns.flatMap((t) => t.web?.sources ?? []);
}

/**
 * What the conversation read from the person's accounts (17 Nov, Sean: "trying to connect to
 * Google Drive and Salesforce … it wasn't able to read or access it there"): sent with each
 * turn, and kept as the project's account items when it is made.
 */
export function itemsRead(turns: readonly Turn[]): ThirdPartyItem[] {
  return turns.flatMap((t) => t.accounts?.items ?? []);
}

export interface FrontDoorState {
  turns: Turn[];
  brief: DraftBrief;
  ready: boolean;
  /** Parts of the outline the user edited: kept as they wrote them (14 Oct call). */
  edited?: BriefField[];
}

const LISTS: { field: Exclude<BriefField, 'objective' | 'audience'>; title: MessageKey; add: MessageKey }[] = [
  { field: 'requirements', title: 'door.requirements', add: 'door.addRequirement' },
  { field: 'evidence', title: 'door.evidence', add: 'door.addFact' },
  { field: 'deliverables', title: 'door.deliverables', add: 'door.addDeliverable' },
  { field: 'stages', title: 'door.stages', add: 'door.addStage' },
  { field: 'approvals', title: 'door.approvals', add: 'door.addApproval' },
];

/**
 * The start of every project: a conversation, with an outline beside it.
 *
 * "Keep this as a conversation for now" (Sean, 6 Oct, email 8) was one of
 * three ways in, hidden in the advanced setup. On the 14 Oct call Sean asked
 * for it to be the way in: "they just start off like they normally would …
 * and if it has an outline on the side … then they can shift over to more of
 * a project level." So the first message is sent as soon as the user starts,
 * the outline beside the chat can be edited directly (a part the user edits
 * is theirs — the backend keeps it as written), and one button turns it into
 * a project. Nothing is saved as project state until that button.
 */
export function FrontDoor({
  opening,
  onReady,
  onReview,
  onBack,
  initialState = null,
  onStateChange,
  material = '',
  attach,
  busyLabel,
  maxQuestions,
  foldWhy = false,
  carried = [],
  goStarts = true,
  goStartsFor,
}: {
  opening: string;
  /** `said`: the user's own turns, to tell what they said from what the brief's drafter assumed. */
  onReady: (brief: DraftBrief, transcript: string, said: string, turns: Turn[]) => void;
  /** The same brief, to the full setup screen first. */
  onReview?: (brief: DraftBrief, transcript: string, said: string, turns: Turn[]) => void;
  onBack: () => void;
  /** A conversation kept from an earlier visit (U2). */
  initialState?: FrontDoorState | null;
  /** Told of every change, so the page can keep the setup between visits. */
  onStateChange?: (state: FrontDoorState) => void;
  /** The words of what the user attached, read with every turn. */
  material?: string;
  /** The attach control, in the composer. */
  attach?: ReactNode;
  /** Set while the page is making the project: the button says so and nothing else can be pressed. */
  busyLabel?: string | null;
  /** "Ask me questions" asks at most this many (Simple: 3); unset, the server's own limit. */
  maxQuestions?: number;
  /** A question's reason behind "Why this question?" rather than printed under it. */
  foldWhy?: boolean;
  /** Items "Start this" carried from the person's accounts: the conversation sees their titles only (7 Nov). */
  carried?: ThirdPartyItem[];
  /** Whether Go starts by itself once the project is made: the person's setting (17 Nov hand pass). */
  goStarts?: boolean;
  /** The person's own id and a change of the Go default, to offer the choice beside "Make it a project" (L-436). */
  goStartsFor?: { userId: string; onChange: (on: boolean) => void };
}) {
  const t = useT();
  const [turns, setTurns] = useState<Turn[]>(initialState?.turns ?? []);
  const [brief, setBrief] = useState<DraftBrief>(initialState?.brief ?? EMPTY_BRIEF);
  const [ready, setReady] = useState(initialState?.ready ?? false);
  const [edited, setEdited] = useState<BriefField[]>(initialState?.edited ?? []);
  useEffect(() => {
    onStateChange?.({ turns, brief, ready, edited });
  }, [turns, brief, ready, edited, onStateChange]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The suggestion last put in the box, so a placeholder left in it is caught before it is sent (8 Dec).
  const [picked, setPicked] = useState<string | null>(null);
  const [fillNote, setFillNote] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  // On while "Ask me questions" is asking: each answer is followed by the next question.
  const [asking, setAsking] = useState(false);
  const [questioning, setQuestioning] = useState(false);

  /** `questions`: the text answers an "Ask me questions" question, so the reply only acknowledges it. */
  const send = async (given?: string, from: Turn[] = turns, questions = false): Promise<Turn[] | null> => {
    const text = (given ?? draft).trim();
    if (!text || busy) return null;
    const next: Turn[] = [...from, { role: 'user', content: text }];
    setTurns(next);
    if (given === undefined) setDraft('');
    setPicked(null);
    setFillNote(null);
    setBusy(true);
    setError(null);
    try {
      // The model reads back its own drafts with the conversation.
      const sent = next.map((t) => ({ role: t.role, content: t.draft ? `${t.content}\n\nDRAFT YOU WROTE:\n${t.draft}` : t.content }));
      // A new project has Web access on (22 Oct), so the conversation that
      // starts one searches as its side chat will.
      const res = await api.frontDoor({
        turns: sent,
        brief,
        edited,
        ...(material.trim() ? { material } : {}),
        ...(carried.length ? { third_party: titlesOnly(carried) } : {}),
        web_access: 'on',
        sources: sourcesFound(from),
        // A new project searches the person's accounts as its side chat does (17 Nov).
        account_search: 'on',
        ...(itemsRead(from).length ? { account_items: itemsRead(from) } : {}),
        // The next question comes as a card; a reply asking its own put two in a row (31 Oct).
        ...(questions ? { questions: true } : {}),
      });
      const web = res.web_query || res.web_note ? { query: res.web_query ?? '', sources: res.web_sources ?? [], ...(res.web_note ? { note: res.web_note } : {}) } : null;
      const accounts = res.account_items?.length || res.account_note
        ? { query: res.account_query ?? '', items: res.account_items ?? [], ...(res.account_note ? { note: res.account_note } : {}) }
        : null;
      const after: Turn[] = [
        ...next,
        {
          role: 'assistant',
          content: res.reply,
          ...(res.draft?.trim() ? { draft: res.draft.trim() } : {}),
          ...(web ? { web } : {}),
          ...(accounts ? { accounts } : {}),
          ...(res.next_prompts?.length ? { next: res.next_prompts } : {}),
        },
      ];
      setTurns(after);
      setBrief(res.brief);
      setReady(res.ready);
      return after;
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t('door.failed'));
      return null;
    } finally {
      setBusy(false);
    }
  };

  /**
   * "Ask me questions" (Sean, 31 Oct: in the conversation, where the outline
   * is, not on the first screen). One question at a time, each written after
   * the last was answered and after reading the conversation so far, so it
   * never asks what was already said. The answer goes into the conversation
   * as the user's turn, so the outline takes it in like anything else said.
   */
  const askNext = async (from: Turn[]) => {
    const asked = questionsAsked(from);
    const stop = (content: string) => {
      setTurns([...from, { role: 'assistant', content }]);
      setAsking(false);
    };
    if (maxQuestions !== undefined && asked.length >= maxQuestions) {
      // No call: the cap is the answer.
      stop(t('guide.enough'));
      return;
    }
    setAsking(true);
    setQuestioning(true);
    setError(null);
    try {
      const conversation = from.map((x) => `${x.role === 'user' ? 'Me' : 'PromptMaster'}: ${x.content}`).join('\n\n');
      // The conversation first: this call reads only the opening of what it is sent.
      const read = setupMaterial(conversation ? `THE CONVERSATION SO FAR:\n${conversation.slice(-QUESTION_CONTEXT_CHARS)}` : '', material, CONTEXT_REQUEST_CHARS);
      const res = await api.guideNextQuestion({
        objective: (brief.objective || opening || from.find((x) => x.role === 'user')?.content || '').trim().slice(0, INPUT_LIMITS.objective),
        answered: asked,
        ...(read ? { material: read } : {}),
        ...(carried.length ? { third_party: titlesOnly(carried) } : {}),
        ...(maxQuestions !== undefined ? { max_questions: maxQuestions } : {}),
        // A new project has Web access on (22 Oct), as the conversation does.
        web_access: 'on',
        sources: sourcesFound(from),
      });
      const web = res.web_query || res.web_note ? { query: res.web_query ?? '', sources: res.web_sources ?? [], ...(res.web_note ? { note: res.web_note } : {}) } : null;
      if (res.enough || !res.question) {
        // The server's reason restates the brief, which reads as a second reply
        // (prod, 31 Oct); the conversation's own reply has just said what changed.
        setTurns([...from, { role: 'assistant', content: t('guide.enough'), ...(web ? { web } : {}) }]);
        setAsking(false);
      } else {
        setTurns([...from, { role: 'assistant', content: res.question.question, question: res.question, ...(web ? { web } : {}) }]);
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t('door.failed'));
      setAsking(false);
    } finally {
      setQuestioning(false);
    }
  };

  const answer = async (answers: string[]) => {
    const after = await send(answers.join('; '), turns, true);
    if (after) await askNext(after);
  };

  const skip = (index: number) => {
    const from = turns.map((x, i) => (i === index ? { ...x, skipped: true } : x));
    setTurns(from);
    void askNext(from);
  };

  // The first message is what the user typed to start: sent at once, as a
  // chat would, not left in the box for a second press.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || turns.length || !opening.trim()) return;
    opened.current = true;
    void send(opening);
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const edit = (field: BriefField, value: string | string[]) => {
    setBrief((b) => ({ ...b, [field]: value }));
    setEdited((e) => (e.includes(field) ? e : [...e, field]));
  };

  const transcript = turns.map((t) => `${t.role === 'user' ? 'Me' : 'PromptMaster'}: ${t.content}`).join('\n\n');
  // What the user typed into the outline is theirs as much as what they said:
  // a requirement added there is never recorded as PromptMaster's assumption.
  const said = [
    ...turns.filter((t) => t.role === 'user').map((t) => t.content),
    ...edited.flatMap((f) => (Array.isArray(brief[f]) ? (brief[f] as string[]) : [brief[f] as string])),
  ].join('\n');
  const making = Boolean(busyLabel);
  // The turns below are named `t`; the translator, for inside them.
  const lbl = t;
  /** Selects a span of the message box once it holds the text: a placeholder to type over, or the end. */
  const selectInBox = (part?: string) => {
    requestAnimationFrame(() => {
      const el = box.current;
      if (!el) return;
      el.focus();
      // What the box holds by now, not the text it was given: a keystroke may already have landed.
      const now = el.value;
      const at = part ? now.indexOf(part) : -1;
      if (at >= 0) el.setSelectionRange(at, at + part!.length);
      else el.setSelectionRange(now.length, now.length);
    });
  };
  /** A suggested message goes into the box to be changed or sent; nothing is sent for the user (8 Dec). */
  const takeSuggestion = (text: string) => {
    setDraft(text);
    setPicked(text);
    setFillNote(null);
    selectInBox(text.match(PLACEHOLDER)?.[0]);
  };
  // While a question is waiting, what is typed and sent is its answer, and the next question follows.
  const submitDraft = () => {
    const last = turns[turns.length - 1];
    const text = draft.trim();
    // "[date]" sent as it stands would go into the outline as the user's own words (L-266).
    const unfilled = unfilledPlaceholders(picked, draft)[0];
    if (unfilled) {
      setFillNote(t('door.fillPlaceholder', { placeholder: unfilled }));
      selectInBox(unfilled);
      return;
    }
    if (asking && last?.question && !last.skipped && text) {
      setDraft('');
      void answer([text]);
    } else void send();
  };

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_300px]">
      <section aria-label={t('door.conversation')} className="rounded-2xl bg-[var(--surface-container-lowest)] px-5 py-4">
        <div className="space-y-3">
          {turns.length === 0 && !busy && (
            <p className="text-body text-[var(--on-surface-variant)]">
              {t('door.intro')}
            </p>
          )}
          {turns.map((t, i) =>
            t.role === 'user' ? (
              <p key={i} className="ms-8 whitespace-pre-wrap rounded-xl bg-[var(--surface-container-high)] px-4 py-2 text-body text-[var(--on-surface)]">
                {t.content}
              </p>
            ) : (
              <div key={i} className="me-8 space-y-2">
                {t.question && asking && !t.skipped && i === turns.length - 1 ? (
                  <GuideQuestionCard
                    key={t.question.id}
                    question={t.question}
                    number={questionsAsked(turns.slice(0, i + 1)).length}
                    max={maxQuestions}
                    foldWhy={foldWhy}
                    disabled={busy || questioning || making}
                    onAnswer={(a) => void answer(a)}
                    onSkip={() => skip(i)}
                    onStop={() => setAsking(false)}
                    onWhateverBest={() => void answer([lbl('guide.whateverBestAnswer')])}
                  />
                ) : (
                  <div className="rounded-xl bg-[var(--surface-container-low)] px-4 py-2 text-body text-[var(--on-surface)]">
                    {t.question && (
                      <p className="mb-1 flex items-center gap-1 text-label text-[var(--on-surface-variant)]">
                        <span aria-hidden className="material-symbols-outlined text-[16px]">quiz</span>
                        {t.skipped ? lbl('guide.skipped') : lbl('door.questionLabel')}
                      </p>
                    )}
                    <MarkdownOutput content={t.content} />
                  </div>
                )}
                {t.draft && <DraftBlock text={t.draft} />}
                {t.web && <SearchNote search={t.web} first={sourcesFound(turns.slice(0, i)).length + 1} />}
                {t.accounts && <AccountsNote read={t.accounts} first={carried.length + itemsRead(turns.slice(0, i)).length + 1} />}
                {/* 8 Dec (Sean): "a suggestion of what the next prompt could be", under the latest reply only. */}
                {i === turns.length - 1 && t.next?.length && !t.question && !busy && !asking && !questioning && !making ? (
                  <NextPrompts prompts={t.next} label={lbl('door.nextPrompts')} note={lbl('door.nextPromptsNote')} onPick={takeSuggestion} />
                ) : null}
              </div>
            )
          )}
          {busy && <p role="status" className="text-label text-[var(--on-surface-variant)]">{t('door.thinking')}</p>}
          {questioning && <p role="status" className="text-label text-[var(--on-surface-variant)]">{t('door.askingQuestion')}</p>}
        </div>
        <div className="mt-4 flex items-end gap-2">
          <AutoGrowTextarea
            ref={box}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value.slice(0, INPUT_LIMITS.message));
              setFillNote(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submitDraft();
              }
            }}
            rows={2}
            aria-label={t('door.message')}
            className="min-w-0 flex-1 resize-none rounded-lg bg-[var(--surface-container-low)] px-3 py-2 text-body text-[var(--on-surface)] outline-none focus:ring-2 focus:ring-[var(--pm-primary)]/40"
          />
          <button onClick={submitDraft} disabled={!draft.trim() || busy || questioning || making} className="rounded-lg bg-[var(--pm-primary)] px-4 py-2 text-label text-[var(--on-primary)] disabled:opacity-40">
            {t('door.send')}
          </button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {asking ? (
            <button
              type="button"
              onClick={() => setAsking(false)}
              disabled={making}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-container-high)] px-3 py-1.5 text-label text-[var(--on-surface)] hover:bg-[var(--surface-container-highest)] disabled:opacity-40"
            >
              <span aria-hidden className="material-symbols-outlined text-[18px]">stop_circle</span>
              {t('door.stopAsking')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void askNext(turns)}
              disabled={busy || questioning || making}
              title={t('door.askQuestionsNote')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-container-high)] px-3 py-1.5 text-label text-[var(--on-surface)] hover:bg-[var(--surface-container-highest)] disabled:opacity-40"
            >
              <span aria-hidden className="material-symbols-outlined text-[18px]">quiz</span>
              {t('door.askQuestions')}
            </button>
          )}
          <span className="text-label text-[var(--on-surface-variant)]">{t('door.askQuestionsNote')}</span>
        </div>
        <p className="mt-2 flex items-start gap-1.5 text-label text-[var(--on-surface-variant)]">
          <span aria-hidden className="material-symbols-outlined text-[16px]">travel_explore</span>
          <span>{t('door.web')}</span>
        </p>
        {fillNote && <p role="alert" className="mt-2 text-label text-[var(--pm-error)]">{fillNote}</p>}
        {attach && <div className="mt-2">{attach}</div>}
        {error && <p role="alert" className="mt-2 text-label text-[var(--pm-error)]">{error}</p>}
        <button onClick={onBack} className="mt-4 text-label text-[var(--on-surface-variant)] hover:underline">{t('start.back')}</button>
      </section>

      <aside aria-label={t('door.briefLabel')} className="h-fit rounded-2xl bg-[var(--surface-container-low)] px-5 py-4">
        <p className="text-label uppercase tracking-wider text-[var(--on-surface-variant)]">{t('door.outlineTitle')}</p>
        <p className="mt-1 text-label text-[var(--on-surface-variant)]">{t('door.outlineNote')}</p>
        {/* 4 Nov (Jordan, via Sean): the fields looked required. */}
        <p data-all-optional className="mt-1 text-label text-[var(--on-surface-variant)]">{t('door.allOptional')}</p>

        <label className="mt-3 block text-label font-semibold text-[var(--on-surface)]" htmlFor="outline-objective">{t('door.objective')}</label>
        <AutoGrowTextarea
          id="outline-objective"
          value={brief.objective}
          onChange={(e) => edit('objective', e.target.value.slice(0, INPUT_LIMITS.objective))}
          rows={2}
          placeholder={t('door.objectivePlaceholder')}
          className="mt-1 w-full resize-none rounded-lg bg-[var(--surface-container-lowest)] px-2.5 py-1.5 text-body text-[var(--on-surface)] outline-none focus:ring-2 focus:ring-[var(--pm-primary)]/40"
        />
        <label className="mt-2 block text-label font-semibold text-[var(--on-surface)]" htmlFor="outline-audience">{t('door.for')}</label>
        <input
          id="outline-audience"
          value={brief.audience}
          onChange={(e) => edit('audience', e.target.value.slice(0, 1000))}
          placeholder={t('door.forPlaceholder')}
          className="mt-1 w-full rounded-lg bg-[var(--surface-container-lowest)] px-2.5 py-1.5 text-label text-[var(--on-surface)] outline-none focus:ring-2 focus:ring-[var(--pm-primary)]/40"
        />
        {LISTS.map(({ field, title, add }) => (
          <OutlineList key={field} title={t(title)} addLabel={t(add)} items={brief[field]} onChange={(items) => edit(field, items)} />
        ))}

        {brief.objective.trim() && (
          <>
            <button
              onClick={() => onReady(brief, transcript, said, turns)}
              disabled={busy || making}
              className={`mt-4 w-full rounded-lg px-4 py-2 text-label font-semibold disabled:opacity-60 ${ready ? 'bg-[var(--pm-primary)] text-[var(--on-primary)]' : 'bg-[var(--surface-container-high)] text-[var(--on-surface)]'}`}
            >
              {busyLabel ?? t('door.make')}
            </button>
            <p className="mt-1.5 text-label text-[var(--on-surface-variant)]">
              {ready ? `${t('door.enough')} ` : ''}{t('door.record')}{goStarts ? ` ${t('start.goStarts')}` : ''}
            </p>
            {goStartsFor && <GoAutostartCheck userId={goStartsFor.userId} on={goStarts} onChange={goStartsFor.onChange} />}
            {onReview && (
              <button
                onClick={() => onReview(brief, transcript, said, turns)}
                disabled={busy || making}
                className="mt-2 text-label text-[var(--on-surface-variant)] underline-offset-4 hover:underline disabled:opacity-60"
              >
                {t('door.review')}
              </button>
            )}
          </>
        )}
      </aside>
    </div>
  );
}

/** What the user might say next: a press puts one in the message box (8 Dec). */
function NextPrompts({ prompts, label, note, onPick }: { prompts: string[]; label: string; note: string; onPick: (text: string) => void }) {
  return (
    <div role="group" aria-label={label} data-next-prompts className="space-y-1.5">
      <p className="flex items-center gap-1 text-label text-[var(--on-surface-variant)]" title={note}>
        <span aria-hidden className="material-symbols-outlined text-[16px]">{'tips_and_updates'}</span>
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {prompts.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onPick(p)}
            title={note}
            className="rounded-lg bg-[var(--surface-container-low)] px-3 py-1.5 text-start text-label text-[var(--on-surface)] hover:bg-[var(--surface-container-high)]"
          >
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One list in the outline: each item editable in place, removable, and one more to add. */
function OutlineList({ title, addLabel, items, onChange }: { title: string; addLabel: string; items: string[]; onChange: (items: string[]) => void }) {
  const [adding, setAdding] = useState('');
  const t = useT();
  const add = () => {
    const text = adding.trim();
    if (!text) return;
    if (!items.includes(text)) onChange([...items, text]);
    setAdding('');
  };
  return (
    <div className="mt-3">
      <p className="text-label font-semibold text-[var(--on-surface)]">{title}</p>
      <ul className="mt-1 space-y-1">
        {items.map((item, i) => (
          <li key={i} className="flex items-start gap-1">
            <input
              aria-label={`${title} ${i + 1}`}
              value={item}
              onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value.slice(0, 600) : x)))}
              onBlur={() => !items[i].trim() && onChange(items.filter((_, j) => j !== i))}
              className="min-w-0 flex-1 rounded-md bg-transparent px-1.5 py-0.5 text-label text-[var(--on-surface-variant)] outline-none hover:bg-[var(--surface-container-lowest)] focus:bg-[var(--surface-container-lowest)] focus:ring-1 focus:ring-[var(--pm-primary)]/40"
            />
            <button
              type="button"
              aria-label={t('door.removeItem', { item })}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
              className="rounded p-0.5 text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-high)]"
            >
              <span aria-hidden className="material-symbols-outlined text-[14px]">close</span>
            </button>
          </li>
        ))}
      </ul>
      <input
        aria-label={addLabel}
        value={adding}
        onChange={(e) => setAdding(e.target.value.slice(0, 600))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
        placeholder={`+ ${addLabel.toLowerCase()}`}
        className="mt-1 w-full rounded-md bg-transparent px-1.5 py-0.5 text-label text-[var(--on-surface)] outline-none placeholder:text-[var(--outline)] focus:bg-[var(--surface-container-lowest)] focus:ring-1 focus:ring-[var(--pm-primary)]/40"
      />
    </div>
  );
}

/** What a reply searched for, and the sources it found, numbered as the reply cites them. */
export function SearchNote({ search, first }: { search: FrontDoorSearch; first: number }) {
  const t = useT();
  return (
    <div className="text-label text-[var(--on-surface-variant)]">
      <p className="flex items-start gap-1.5">
        <span aria-hidden className="material-symbols-outlined text-[16px]">{search.note ? 'public_off' : 'travel_explore'}</span>
        <span>
          {search.note ||
            t('door.searched', {
              query: search.query,
              found: search.sources.length ? t('door.newSources', { count: search.sources.length }) : t('door.noSources'),
            })}
        </span>
      </p>
      {search.sources.length > 0 && (
        <ol className="mt-1 space-y-0.5 ps-6">
          {search.sources.map((s, i) => (
            <li key={s.url} className="break-words">
              [S{first + i}]{' '}
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-[var(--on-surface)]">
                {s.title || s.url}
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** What a reply read from the person's accounts, numbered as the reply cites them ([T n]). */
export function AccountsNote({ read, first }: { read: { query: string; items: ThirdPartyItem[]; note?: string }; first: number }) {
  const t = useT();
  return (
    <div data-accounts-read className="text-label text-[var(--on-surface-variant)]">
      <p className="flex items-start gap-1.5">
        <span aria-hidden className="material-symbols-outlined text-[16px]">{'inbox'}</span>
        <span>{read.items.length ? t('door.accountsRead', { count: read.items.length }) : read.note}</span>
      </p>
      {read.items.length > 0 && (
        <ol className="mt-1 space-y-0.5 ps-6">
          {read.items.map((item, i) => (
            <li key={`${item.kind}:${item.title}`} className="break-words">
              {`[T${first + i}] `}{item.source ? `${item.source} · ` : ''}{item.title}
            </li>
          ))}
        </ol>
      )}
      {read.items.length > 0 && read.note && <p className="mt-1">{read.note}</p>}
    </div>
  );
}

/** A piece of writing to use as it stands, apart from the explanation, with a copy button. */
function DraftBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const t = useT();
  return (
    <section aria-label={t('door.draft')} className="rounded-xl bg-[var(--surface-container-lowest)] px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
      <div className="flex items-center justify-between gap-2">
        <p className="text-label uppercase tracking-wider text-[var(--on-surface-variant)]">{t('door.draft')}</p>
        <button
          type="button"
          onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => undefined)}
          className="flex items-center gap-1 rounded-lg bg-[var(--surface-container-high)] px-3 py-1 text-label text-[var(--on-surface)]"
        >
          <span aria-hidden className="material-symbols-outlined text-[16px]">content_copy</span>
          {copied ? t('door.copied') : t('door.copy')}
        </button>
      </div>
      <div className="mt-2 text-body text-[var(--on-surface)]">
        <MarkdownOutput content={text} />
      </div>
    </section>
  );
}
