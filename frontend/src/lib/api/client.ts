import type { QuestionScreen } from '@/lib/agent/question-screen';
import type {
  PMInput,
  MeasuredLine,
  AssembledPrompt,
  Iteration,
  EvaluationResult,
  ModeConfig,
  FlowTriggerType,
  FlowInspectType,
  FlowInspectResult,
  ChatMessage,
  ChatMessageRequest,
  ChatMessageResponse,
  ApplyToAnswerRequest,
  GuideQuestion,
  ReplyAction,
  SuggestActionsRequest,
  SaveAsNewVersionRequest,
  IterationFromConversationResponse,
  ContinueDocumentRequest,
  GenerateSetupRequest,
  GenerateSetupResponse,
  GuideQuestionsResponse,
  AuditFindingsRequest,
  AuditFindingsResponse,
  ApplyAuditRequest,
  ApplyRecommendationsRequest,
  ApplyRecommendationsResponse,
  ContinuitySnapshot,
  DetectLongFormResponse,
  GenerateOutlineResponse,
  GenerateSectionResponse,
  OutlineSection,
  EvaluateStageArtifactRequest,
  EvaluateStageArtifactResponse,
  GenerateStageArtifactRequest,
  GenerateStageArtifactResponse,
  ThirdPartyItem,
} from '@/types';
import { createClient } from '@/lib/supabase/client';
import type { WorkMatch } from '@/lib/workflow/lookup';
import type { AgentStateDigest } from '@/lib/agent/digest';
import type {
  AgentTextResponse,
  NextActionRequest,
  NextActionResponse,
  SandboxRunResponse,
  WriteCodeResponse,
} from '@/types/agent';
import {
  REQUEST_ID_HEADER,
  USAGE_HEADER,
  parseUsageHeader,
  type UsageEvent,
} from '@/lib/observability/usage';
import { withSpent } from '@/lib/observability/spent';
import {
  currentUsageProject,
  recordErrorEvent,
  recordModelUsage,
} from '@/lib/supabase/model-usage';
import { languageHeaders } from './language';
import { thinkingHeaders } from './thinking';
import { EvaluationDidNotRun } from '@/lib/workflow/evaluation-failure';
import type {
  ConnectedFile,
  ConnectedText,
  Connection,
  PreviewItem,
  Skipped,
  ToolkitSlug,
  toPicked,
} from '@/lib/connections/items';
import type { OutreachDraftedMessage, OutreachMailbox, OutreachSentCheck } from '@/types/outreach';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

/** FR-18: the pre-flight answer to "is this a large job?". Mirrors `EstimateJobResponse`. */
export interface JobEstimate {
  section_count: number;
  llm_calls: number;
  estimated_tokens_in: number;
  estimated_tokens_out: number;
  /** null when the model's price is unknown. Render as "cost unknown", not $0. */
  estimated_cost_usd: number | null;
  is_large: boolean;
  /** The sentence to show. Written server-side so copy and threshold cannot drift. */
  warning: string | null;
}

/**
 * An API failure that carries the HTTP status, so callers can branch on 401 —
 * and, since FR-16, the backend's classification of what actually went wrong.
 *
 * `message` is the plain-language recovery sentence when the server classified
 * the failure, and the raw detail string when it did not. `technical` is the
 * unvarnished cause, which is what the "view technical details" disclosure
 * shows; it is deliberately never the thing rendered by default.
 */
export class ApiError extends Error {
  readonly code?: string;
  readonly title?: string;
  readonly retryable?: boolean;
  readonly retryAfter?: number | null;
  readonly technical?: string;
  readonly providerStatus?: number | null;

  constructor(
    message: string,
    readonly status: number,
    classified?: {
      code?: string;
      title?: string;
      retryable?: boolean;
      retryAfter?: number | null;
      technical?: string;
      providerStatus?: number | null;
    }
  ) {
    super(message);
    this.name = 'ApiError';
    Object.assign(this, classified ?? {});
  }
}

/**
 * FastAPI serialises `detail` verbatim, so it arrives as either the legacy
 * string or the FR-16 object. Reading both keeps a client deployed ahead of
 * the backend — or behind it — working rather than showing "API error: 502".
 */
function toApiError(body: unknown, status: number): ApiError {
  const detail = (body as { detail?: unknown } | null)?.detail;

  if (detail && typeof detail === 'object') {
    const d = detail as Record<string, unknown>;
    const message =
      typeof d.message === 'string' && d.message
        ? d.message
        : typeof d.detail === 'string'
          ? d.detail
          : `API error: ${status}`;
    return new ApiError(message, status, {
      code: typeof d.code === 'string' ? d.code : undefined,
      title: typeof d.title === 'string' ? d.title : undefined,
      retryable: typeof d.retryable === 'boolean' ? d.retryable : undefined,
      retryAfter: typeof d.retry_after === 'number' ? d.retry_after : null,
      technical: typeof d.detail === 'string' ? d.detail : undefined,
      providerStatus: typeof d.provider_status === 'number' ? d.provider_status : null,
    });
  }

  return new ApiError(
    typeof detail === 'string' ? detail : `API error: ${status}`,
    status
  );
}

/**
 * getSession() reads the locally cached session; getUser() would make a network
 * round-trip to Supabase on every one of the ~20 API methods. supabase-js
 * refreshes in the background, so the cached token is normally fresh.
 */
async function authHeader(): Promise<Record<string, string>> {
  try {
    const { data } = await createClient().auth.getSession();
    const token = data.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    // Never block a request on an auth-layer failure; the backend decides.
    return {};
  }
}

/**
 * Single-flight refresh. Without this, twenty parallel calls that all 401 fire
 * twenty refreshes and race each other into a revoked-refresh-token loop.
 */
let refreshInFlight: Promise<boolean> | null = null;

async function doRefresh(): Promise<boolean> {
  try {
    const { data, error } = await createClient().auth.refreshSession();
    return Boolean(data.session) && !error;
  } catch {
    return false;
  }
}

function refreshSessionOnce(): Promise<boolean> {
  if (!refreshInFlight) {
    const pending = doRefresh().finally(() => {
      refreshInFlight = null;
    });
    refreshInFlight = pending;
    return pending;
  }
  return refreshInFlight;
}

/**
 * FR-19: one id, followed across the client, the API, and the drain.
 *
 * Generated here rather than server-side so that a request which never arrives
 * — a network failure, a CORS rejection, a cold-start timeout — still has an id
 * to report. The backend adopts an inbound `X-Request-Id` rather than minting
 * its own, so this is the id that appears in its log lines and on the
 * `model_usage` row.
 */
function newRequestId(): string {
  try {
    return crypto.randomUUID().replace(/-/g, '');
  } catch {
    // `crypto.randomUUID` needs a secure context. Correlation is not security,
    // so a weaker id here is fine; having none is not.
    return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
}

async function rawFetch(
  path: string,
  options: RequestInit | undefined,
  requestId: string
): Promise<Response> {
  const projectId = currentUsageProject();
  return fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      [REQUEST_ID_HEADER]: requestId,
      // Attribution only — the backend uses it to tag its log lines. It is not
      // an authorisation input on either side, and it is absent outside a
      // project, which is a real and expected state.
      ...(projectId ? { 'X-PromptMaster-Project': projectId } : {}),
      // How hard the model thinks for this project (Standard sends nothing).
      ...thinkingHeaders(),
      ...languageHeaders(),
      ...(await authHeader()),
      ...options?.headers,
    },
  });
}

/**
 * Read one response header without ever throwing.
 *
 * A `Response` from the platform always has `headers`, but this is the only
 * thing standing between a stubbed or exotic response object and a request path
 * that dies on telemetry. The whole design commitment is that metering can lose
 * a row but must never lose a generation, and that commitment is worth four
 * lines rather than an assumption.
 */
function header(res: Response, name: string): string | null {
  try {
    return res.headers?.get(name) ?? null;
  } catch {
    return null;
  }
}

/**
 * FR-18: persist what the request spent, off the response header.
 *
 * Deliberately not awaited by the caller. Metering is bookkeeping attached to a
 * response the user is already looking at; making them wait on an insert to see
 * their own generation would be the wrong trade in every case. Failures inside
 * are swallowed by `recordModelUsage` itself.
 */
function meter(res: Response, path: string, requestId: string): UsageEvent[] {
  const events = parseUsageHeader(header(res, USAGE_HEADER));
  if (events.length === 0) return events;
  void recordModelUsage(events, { route: path, requestId });
  return events;
}

/** `fetch` rejects with a TypeError when the connection itself failed. */
function isNetworkFailure(e: unknown): boolean {
  return e instanceof TypeError;
}

function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/** Resolve once the page is visible again (or at once outside a browser). */
function untilVisible(signal?: AbortSignal | null): Promise<void> {
  if (!pageHidden()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      if (pageHidden() && !signal?.aborted) return;
      document.removeEventListener('visibilitychange', done);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    document.addEventListener('visibilitychange', done);
    signal?.addEventListener('abort', done);
  });
}

export const RECONNECT_DELAY_MS = 1500;

/**
 * A request that fails this long after it was sent, on a page that stayed open,
 * hit the server's time limit rather than a dropped connection (L-276).
 * 22 Nov, Sean, Migration Week: four tries of a revision each ran until the
 * platform stopped them, five minutes apart, and the page said the connection
 * had dropped twice. Asking again then only waits as long again.
 */
export const SLOW_FAILURE_MS = 120_000;

/**
 * One request, retried once if the connection dropped.
 *
 * On 4 Oct "Apply the findings" failed with Safari's "Load failed" on an iPad
 * while the backend logged a 200 after 63s: iOS suspends a tab's requests when
 * you switch to another app. The backend holds no state, so asking again is
 * safe — nothing is saved until an answer arrives. If the page was hidden, the
 * retry waits until it is visible again; a second failure says, in words, what
 * happened rather than "Load failed".
 */
async function sendWithReconnect(path: string, options: RequestInit | undefined, requestId: string): Promise<Response> {
  const signal = options?.signal;
  const sentAt = Date.now();
  let wasHidden = pageHidden();
  const onVisibility = () => {
    if (pageHidden()) wasHidden = true;
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  try {
    try {
      return await rawFetch(path, options, requestId);
    } catch (e) {
      if (!isNetworkFailure(e) || signal?.aborted) throw e;
      const waited = Date.now() - sentAt;
      if (!wasHidden && !pageHidden() && waited >= SLOW_FAILURE_MS) {
        const minutes = Math.max(1, Math.round(waited / 60_000));
        const error = new ApiError(
          `PromptMaster did not answer within ${minutes} minute${minutes === 1 ? '' : 's'}, so it stopped. Nothing was changed.`,
          0,
          { code: 'no_answer_in_time', title: 'No answer in time', retryable: true, technical: `waited ${waited} ms; ${e instanceof Error ? e.message : String(e)}` }
        );
        void recordErrorEvent({
          code: 'no_answer_in_time', title: error.title ?? '', message: error.message, technical: error.technical,
          route: path, requestId, httpStatus: 0,
        });
        throw error;
      }
      if (wasHidden || pageHidden()) await untilVisible(signal);
      else await new Promise((r) => setTimeout(r, RECONNECT_DELAY_MS));
      if (signal?.aborted) throw e;
    }
    try {
      return await rawFetch(path, options, newRequestId());
    } catch (e) {
      if (!isNetworkFailure(e) || signal?.aborted) throw e;
      const error = new ApiError(
        'The connection dropped before PromptMaster answered, twice. Nothing was changed. Try again when the connection is steady.',
        0,
        { code: 'network', title: 'The connection dropped', retryable: true, technical: e instanceof Error ? e.message : String(e) }
      );
      void recordErrorEvent({
        code: 'network', title: error.title ?? '', message: error.message, technical: error.technical,
        route: path, requestId, httpStatus: 0,
      });
      throw error;
    }
  } finally {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
  }
}

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const requestId = newRequestId();
  let res = await sendWithReconnect(path, options, requestId);

  // An expired token is the common case and is silently recoverable; retry once.
  if (res.status === 401 && (await refreshSessionOnce())) {
    // A retry is a second billable request, so it carries a second id rather
    // than reusing the first — otherwise two sets of usage rows would collapse
    // onto one correlation id and the log would show one request that somehow
    // spent twice.
    meter(res, path, requestId);
    res = await rawFetch(path, options, newRequestId());
  }

  // Read usage before branching on `ok`: a request can fail *after* spending
  // money. A stage generation whose evaluation call 502s has already paid for
  // the generation, and that is exactly the spend an operator needs to see.
  const spent = meter(res, path, header(res, REQUEST_ID_HEADER) ?? requestId);

  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: res.statusText }));
    const error = toApiError(body, res.status);
    void recordErrorEvent({
      code: error.code ?? 'unknown',
      title: error.title ?? '',
      message: error.message,
      technical: error.technical,
      route: path,
      requestId: header(res, REQUEST_ID_HEADER) ?? requestId,
      httpStatus: res.status,
    });
    throw error;
  }
  // What this response cost rides on it, out of sight of JSON, for the
  // surfaces that show it (31 Oct): `spentOn(response)`.
  return withSpent(await res.json(), spent);
}

export const api = {
  async buildPrompt(inputs: PMInput): Promise<AssembledPrompt> {
    return apiFetch('/api/build-prompt', {
      method: 'POST',
      body: JSON.stringify({ inputs }),
    });
  },

  async runIteration(req: {
    inputs: PMInput;
    prompt_text: string;
    system_text: string;
    iteration_number: number;
    iteration_history?: Iteration[];
    source?: string;
    model?: string;
  }): Promise<{ iteration: Iteration; suggestions: string[] }> {
    return apiFetch('/api/run-iteration', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async buildRealignment(req: {
    inputs: PMInput;
    evaluation: EvaluationResult;
    iteration_history?: Iteration[];
    model?: string;
  }): Promise<{ realignment_prompt: string }> {
    return apiFetch('/api/build-realignment', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async flowTrigger(req: {
    inputs: PMInput;
    current_output: string;
    trigger: FlowTriggerType;
    iteration_number: number;
    evaluation?: EvaluationResult | null;
    iteration_history?: Iteration[];
    model?: string;
    web_access?: 'on' | 'off';
  }): Promise<{ iteration: Iteration; suggestions: string[] } & import('@/lib/workflow/web-found').WebUse> {
    return apiFetch('/api/flow-trigger', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async flowInspect(req: {
    inputs: PMInput;
    current_output: string;
    inspection: FlowInspectType;
    iteration_history?: Iteration[];
    model?: string;
  }): Promise<FlowInspectResult> {
    return apiFetch('/api/flow-inspect', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async chatMessage(req: ChatMessageRequest): Promise<ChatMessageResponse> {
    return apiFetch('/api/chat-message', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  /** The figures a finished stage established, each exactly as written. */
  async extractFigures(req: { stage_label: string; content: string; model?: string }): Promise<{ figures: { name: string; value: string; context: string }[] }> {
    return apiFetch('/api/extract-figures', { method: 'POST', body: JSON.stringify(req) });
  },

  /**
   * Sentences whose conclusion no longer follows from a fact that replaced
   * something (18 Oct, Summit). One small call; records nothing; a failed
   * check reports nothing.
   */
  async claimSupport(
    req: { stage_label: string; text: string; supplied: string; record?: string[]; model?: string },
    signal?: AbortSignal
  ): Promise<{ claims: { quote: string; supplied: string; why: string }[] }> {
    return apiFetch('/api/claim-support', { method: 'POST', body: JSON.stringify(req), signal });
  },

  async dependentClaims(
    req: { stage_label: string; text: string; changed: { statement: string; replaces?: string }[]; facts?: string[]; model?: string },
    signal?: AbortSignal
  ): Promise<{ claims: { quote: string; fact: string; why: string }[] }> {
    return apiFetch('/api/dependent-claims', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /** Look named works up in OpenAlex. No model call; nothing is stored. */
  async agentLiterature(works: { id: string; work: string }[], signal?: AbortSignal): Promise<{ matches: WorkMatch[]; source: string }> {
    return apiFetch('/api/agent/literature', { method: 'POST', body: JSON.stringify({ works }), signal });
  },

  /** Search OpenAlex by topic. No model call; nothing is stored. `reached` false means the index could not be asked. */
  async agentLiteratureSearch(query: string, limit: number, signal?: AbortSignal): Promise<{ works: WorkMatch[]; reached: boolean; source: string }> {
    return apiFetch('/api/agent/literature-search', { method: 'POST', body: JSON.stringify({ query, limit }), signal });
  },

  /** A chat answer as at most four things to do about it. Changes nothing. */
  async suggestActions(req: SuggestActionsRequest, signal?: AbortSignal): Promise<{ actions: ReplyAction[] }> {
    return apiFetch('/api/suggest-actions', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /** A targeted change to a long text as exact edits, applied in code (L-372). */
  async patchEdit(
    req: { inputs: PMInput; text: string; instruction: string; stage_label?: string; model?: string },
    signal?: AbortSignal
  ): Promise<{ edits: { find: string; replace: string }[]; rewrite_needed: boolean; note: string }> {
    return apiFetch('/api/patch-edit', { method: 'POST', body: JSON.stringify(req), signal });
  },

  async applyToAnswer(req: ApplyToAnswerRequest): Promise<IterationFromConversationResponse> {
    return apiFetch('/api/apply-to-answer', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async saveAsNewVersion(req: SaveAsNewVersionRequest): Promise<IterationFromConversationResponse> {
    return apiFetch('/api/save-as-new-version', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async continueDocument(req: ContinueDocumentRequest, signal?: AbortSignal): Promise<IterationFromConversationResponse> {
    return apiFetch('/api/continue-document', {
      method: 'POST',
      body: JSON.stringify(req),
      signal,
    });
  },

  /**
   * FR-18: what a drafting run will cost, before it is enqueued.
   *
   * Makes no LLM call — it is arithmetic over the backend's own limits plus the
   * live OpenRouter price. A warning that costs a model call to produce, or
   * that arrives after a round-trip the user will not wait through, is a
   * warning nobody sees.
   */
  async estimateJob(req: { section_count: number; model?: string }): Promise<JobEstimate> {
    return apiFetch('/api/estimate-job', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async detectLongForm(req: { inputs: PMInput; model?: string }): Promise<DetectLongFormResponse> {
    return apiFetch('/api/detect-long-form', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async generateOutline(req: {
    inputs: PMInput;
    suggested_section_count: number;
    model?: string;
    web_access?: 'on' | 'off';
    /** The stages after this plan, by label: what they do is not a section (5 Nov). */
    later_stages?: string[];
    /** The chapters as they stand, when a plan is regenerated: the ones it keeps keep their ids. */
    existing?: { id: string; title: string; abstract: string }[];
    /** The earlier stages' current text: the plan follows the parts they set out (1 Dec second pass). */
    governing?: string;
    /** The plan stage's own minimum number of sections: a one-chapter brief is split into its parts (12 Dec). */
    min_sections?: number;
  }): Promise<GenerateOutlineResponse> {
    return apiFetch('/api/generate-outline', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  /** A change carried into a chapter plan, every chapter and id kept. One model call; saves nothing. */
  async reviseOutline(
    req: { inputs: PMInput; items: { id: string; title: string; abstract: string }[]; reason: string; governing?: string; model?: string },
    signal?: AbortSignal
  ): Promise<{ items: { id: string; title: string; abstract: string }[]; restructure: string }> {
    return apiFetch('/api/revise-outline', { method: 'POST', body: JSON.stringify(req), signal });
  },

  async generateSection(req: {
    inputs: PMInput;
    outline: OutlineSection[];
    section_index: number;
    prior_snapshot: ContinuitySnapshot | null;
    prev_section_content: string;
    model?: string;
  }): Promise<GenerateSectionResponse> {
    return apiFetch('/api/generate-section', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async finalizeLongForm(req: {
    inputs: PMInput;
    merged_content: string;
    outline: OutlineSection[];
    iteration_number: number;
    iteration_history: Iteration[];
    model?: string;
  }): Promise<IterationFromConversationResponse> {
    return apiFetch('/api/finalize-long-form', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  /**
   * Draft one stage's artifact. 1 LLM call.
   *
   * One method for all five renderers and both workflows — the stage
   * descriptor and item schema carry the difference, so adding a workflow
   * never adds a call site here.
   */
  async generateStageArtifact(
    req: GenerateStageArtifactRequest,
    signal?: AbortSignal
  ): Promise<GenerateStageArtifactResponse> {
    return apiFetch('/api/generate-stage-artifact', {
      method: 'POST',
      body: JSON.stringify(req),
      // Drafting has to be interruptible: a user who navigates away mid-draft
      // must not have a stale response land on the stage they moved to.
      signal,
    });
  },

  /**
   * Evaluate one stage's artifact. 1 LLM call. FR-11, FR-12.
   *
   * User-triggered rather than automatic on generation: the product decision
   * is that the cost is visible and chosen. Interruptible for the same reason
   * drafting is — a response landing on a stage the user has left is worse
   * than no response.
   */
  async evaluateStageArtifact(
    req: EvaluateStageArtifactRequest,
    signal?: AbortSignal
  ): Promise<EvaluateStageArtifactResponse> {
    const res = await apiFetch<EvaluateStageArtifactResponse>('/api/evaluate-stage-artifact', {
      method: 'POST',
      body: JSON.stringify(req),
      signal,
    });
    // A check that could not run is an error to every caller, never a
    // result to save (2 Nov: it was saved as Medium ×3 and shown as Done).
    if (res.evaluation?.failed) throw new EvaluationDidNotRun(res.evaluation.failure);
    return res;
  },

  /** Propose the stages of a workflow for this kind of work (3 Oct call). 1 LLM call; saves nothing. */
  /**
   * How much process a request needs (11 Nov): concise, standard or full. A rule
   * where the request's own words settle it, else one small call. Never fails
   * on the server: an unreadable answer is `standard`, marked `default`.
   */
  async sizeRequest(req: { description: string; attached_chars?: number; rule_only?: boolean }): Promise<import('@/lib/workflow/request-size').RequestSize> {
    return apiFetch('/api/size-request', { method: 'POST', body: JSON.stringify(req) });
  },

  async generateWorkflow(req: { description: string; objective?: string; web_access?: 'on' | 'off'; depth?: 'standard' | 'full'; stages?: string[]; approvals?: string[] }): Promise<{ workflow: import('@/lib/workflow/custom').DesignedWorkflow }> {
    return apiFetch('/api/generate-workflow', { method: 'POST', body: JSON.stringify(req) });
  },

  /**
   * Personal details a revision states that the user never supplied, when the
   * project says not to invent them (14 Oct). Each quote is verbatim in the
   * revision and absent from the text before. Records nothing; a failed check
   * reports nothing.
   */
  async checkNewClaims(req: { before: string; after: string; supplied: string; instruction?: string; model?: string }): Promise<{ claims: { quote: string; why: string }[] }> {
    return apiFetch('/api/check-new-claims', { method: 'POST', body: JSON.stringify(req) });
  },

  /**
   * Accepted facts a revision contradicts in meaning, each rewritten to agree
   * (L-72), and the standing changes its instruction states (12 Oct). Records nothing.
   */
  async revisionFacts(req: {
    instruction: string;
    before: string;
    after: string;
    facts: { id: string; statement: string }[];
    /** The stored objective and constraints, so an instruction that replaces them is offered as a setup change (1 Nov). */
    setup?: { objective: string; constraints: string; output_format?: string };
    model?: string;
  }): Promise<{
    changes: { fact_id: string; proposed: string; quote: string; why: string }[];
    additions?: { statement: string; kind: 'fact' | 'requirement'; quote: string; request?: boolean; approval?: boolean; approved_by?: string }[];
    setup_changes?: { field: 'objective' | 'constraints' | 'output_format'; proposed: string; quote: string }[];
  }> {
    return apiFetch('/api/revision-facts', { method: 'POST', body: JSON.stringify(req) });
  },

  /**
   * Up to three pieces of work from what someone typed or attached (the client's call,
   * 4 Nov), or (7 Nov) emails, meetings and files from a connected account, already read
   * through `searchConnections`. One model call; nothing is saved.
   */
  async suggestWorkflows(req: {
    items: { kind: 'note' | 'file' | 'email' | 'calendar_event' | 'crm_record'; source?: string; title: string; text: string }[];
    catalog: { key: string; title: string; description: string }[];
    profile?: Record<string, string>;
  }): Promise<{
    work_summary: string;
    suggestions: { example_key: string; title: string; why: string; objective: string; based_on: number[] }[];
    model_used: string;
  }> {
    return apiFetch('/api/suggest-workflows', { method: 'POST', body: JSON.stringify(req) });
  },

  /**
   * Connected accounts through Composio (the client's call, 7 Nov). Composio holds
   * each connection. `backend/routers/connections.py`.
   */
  async listConnections(): Promise<{ accounts: Connection[]; toolkits: { slug: ToolkitSlug; label: string; reads: string }[] }> {
    return apiFetch('/api/connections');
  },

  /**
   * The message that goes with one saved version (L-484): one model call from the purpose, the version, what
   * changed and the approvals on record, which it may not add to. Saves nothing.
   */
  shareDraft(req: {
    purpose: 'deliver' | 'decide' | 'update' | 'correct';
    project_title: string;
    version_label: string;
    version_text: string;
    recipient_name: string;
    sender_note: string;
    question: string;
    changes: string[];
    approvals: { record: string; approval: string; by: string }[];
    pending: string[];
    link: string;
    received_label: string;
    model?: string;
  }): Promise<{ subject: string; body: string; model_used: string }> {
    return apiFetch('/api/share/draft', { method: 'POST', body: JSON.stringify(req) });
  },

  /** One email through the person's own connected Gmail, on their confirmed press (L-484). Go never calls it. */
  shareSend(req: { to: string; subject: string; body: string; confirmed: true; brief: string[]; facts: string[]; version_text: string }): Promise<{ message_id: string; thread_url: string; sent_as: string }> {
    return apiFetch('/api/share/send', { method: 'POST', body: JSON.stringify(req) });
  },

  /** The connected Gmail and Outlook accounts that can send, each with the address it sends as (26 Nov). */
  outreachMailbox(): Promise<{ mailboxes: OutreachMailbox[] }> {
    return apiFetch('/api/outreach/mailbox');
  },

  /** Who the person's Gmail has already written to among these addresses and companies: dates, subjects, thread links (26 Nov). */
  outreachSentCheck(req: { addresses: string[]; domains: string[] }): Promise<OutreachSentCheck> {
    return apiFetch('/api/outreach/sent-check', { method: 'POST', body: JSON.stringify(req) });
  },

  /** Check each email may go out and mint its ticket; the hash is computed by the backend (26 Nov). */
  outreachTickets(approvals: { approval_id: string; purpose: 'send' | 'test' | 'followup'; snapshot: unknown }[]): Promise<{ approval_id: string; message_hash: string; ticket: string; problems: string[] }[]> {
    return apiFetch('/api/outreach/tickets', { method: 'POST', body: JSON.stringify({ approvals }) });
  },

  /** A test email as it arrived in the person's own inbox: logo, signature once, links, body (26 Nov). */
  outreachCheckTest(req: { snapshot: unknown; message_id: string }): Promise<{ checks: { key: string; ok: boolean; detail: string }[] }> {
    return apiFetch('/api/outreach/check-test', { method: 'POST', body: JSON.stringify(req) });
  },

  /** The standard outreach message and its follow-up, from the brief (26 Nov). A writer: may search the web. */
  /** Who a reply says to write to instead, each with the reply's own words (27 Nov). One small call; saves nothing. */
  outreachReplySuggestion(req: { reply: string; contact: string; company: string }): Promise<{ people: { name: string; role: string; email: string; quote: string }[] }> {
    return apiFetch('/api/outreach/reply-suggestion', { method: 'POST', body: JSON.stringify(req) });
  },

  /** Fill in up to five contacts from the web, each value with its source (27 Nov). Saves nothing; 409 while Web access is off. */
  researchContacts(
    req: { inputs: PMInput; brief: string; rows: import('@/lib/outreach/research').ResearchRow[]; web_access: 'on' | 'off' },
    signal?: AbortSignal
  ): Promise<import('@/lib/outreach/research-run').ResearchResponse> {
    return apiFetch('/api/outreach/research', { method: 'POST', body: JSON.stringify(req), signal });
  },

  draftOutreachMessage(req: { inputs: PMInput; brief: string; model?: string; web_access?: 'on' | 'off' }): Promise<OutreachDraftedMessage> {
    return apiFetch('/api/outreach/draft-message', { method: 'POST', body: JSON.stringify(req) });
  },

  /** Composio's consent link for one account; the person approves on Google's or Microsoft's own screen. */
  async linkConnection(toolkit: ToolkitSlug, callbackUrl: string): Promise<{ redirect_url: string }> {
    return apiFetch('/api/connections/link', { method: 'POST', body: JSON.stringify({ toolkit, callback_url: callbackUrl }) });
  },

  /** After the consent screen: the connection exists and is the caller's. */
  async confirmConnection(connectedAccountId: string): Promise<Connection> {
    return apiFetch('/api/connections/confirm', { method: 'POST', body: JSON.stringify({ connected_account_id: connectedAccountId }) });
  },

  /** Remove a connection and revoke the grant at Google or Microsoft. */
  async disconnect(connectionId: string): Promise<{ deleted: boolean }> {
    return apiFetch(`/api/connections/${encodeURIComponent(connectionId)}`, { method: 'DELETE' });
  },

  /** The newest of each kind and the next meetings, without contents. */
  async previewConnections(toolkits: ToolkitSlug[] = []): Promise<{ items: PreviewItem[]; problems: { toolkit: ToolkitSlug; message: string }[] }> {
    return apiFetch('/api/connections/preview', { method: 'POST', body: JSON.stringify({ toolkits }) });
  },

  /**
   * Search the whole of every connected account and read the best matches (8 Nov, L-203).
   * Words, nothing (what is going on now), or a meeting to prepare for. PDFs and Office
   * files come back for this browser to read.
   */
  async searchConnections(req: { words?: string; meeting?: ReturnType<typeof toPicked>; people?: string[] }): Promise<{
    query: string;
    matches: number;
    items: ConnectedText[];
    files: ConnectedFile[];
    skipped: Skipped[];
    problems: { toolkit: ToolkitSlug; message: string }[];
  }> {
    return apiFetch('/api/connections/search', { method: 'POST', body: JSON.stringify(req) });
  },

  /** One turn of the conversational front door: a reply and the draft brief (6 Oct, email 8). Saves nothing. */
  async frontDoor(req: {
    turns: { role: 'user' | 'assistant'; content: string }[];
    brief: import('@/components/projects/front-door').DraftBrief;
    /** Parts of the outline the user edited; the backend keeps them as written (14 Oct call). */
    edited?: import('@/components/projects/front-door').BriefField[];
    /** The words of what the user attached. */
    material?: string;
    /** On, a turn that needs the web is searched (22 Oct). */
    web_access?: 'on' | 'off';
    /** What the conversation's searches found so far, in citation order. */
    sources?: { url: string; title: string; excerpt: string }[];
    /** The last turn answers an "Ask me questions" question: the reply asks none (31 Oct). */
    questions?: boolean;
    /** Items "Start this" carried from the person's accounts: titles only (7 Nov). */
    third_party?: ThirdPartyItem[];
    /** Search the person's connected accounts when a turn needs them (17 Nov). */
    account_search?: 'on' | 'off';
    /** What this conversation read from them so far, sent back each turn. */
    account_items?: ThirdPartyItem[];
  }): Promise<{
    reply: string;
    draft?: string;
    brief: import('@/components/projects/front-door').DraftBrief;
    ready: boolean;
    web_query?: string;
    /** Sources new to the conversation, cited after the ones sent. */
    web_sources?: { url: string; title: string; excerpt: string }[];
    web_note?: string;
    /** What this turn read from the person's accounts (17 Nov). */
    account_query?: string;
    account_items?: ThirdPartyItem[];
    account_note?: string;
    /** Up to three messages the user might send next, with [placeholders] for what only they know (8 Dec). */
    next_prompts?: string[];
  }> {
    return apiFetch('/api/front-door', { method: 'POST', body: JSON.stringify(req) });
  },

  /** A targeted change to a designed workflow: only what the request names changes (6 Oct, email 11). Saves nothing. */
  async reviseWorkflow(req: { workflow: import('@/lib/workflow/custom').DesignedWorkflow; request: string }): Promise<{
    workflow: import('@/lib/workflow/custom').DesignedWorkflow;
    changes: string[];
    unsupported: { request: string; reason: string }[];
    note: string;
  }> {
    return apiFetch('/api/revise-workflow', { method: 'POST', body: JSON.stringify(req) });
  },

  async generateSetup(req: GenerateSetupRequest): Promise<GenerateSetupResponse> {
    return apiFetch('/api/generate-setup', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  /** PM-09 "Guide me": a few questions before recommending a setup. 1 LLM call. */
  /** "Guide me", one question at a time: the next question given the answers so far, or that there is enough. */
  async guideNextQuestion(req: {
    objective: string;
    answered: { question: string; answer: string }[];
    material?: string;
    max_questions?: number;
    /** On, a question that needs current outside facts is searched first (22 Oct). */
    web_access?: 'on' | 'off';
    /** What this intake's searches found so far; a new search's sources follow them. */
    sources?: { url: string; title: string; excerpt: string }[];
    /** Items "Start this" carried from the person's accounts: titles only (7 Nov). */
    third_party?: ThirdPartyItem[];
  }): Promise<{
    enough: boolean;
    question: GuideQuestion | null;
    reason: string;
    web_query?: string;
    web_sources?: { url: string; title: string; excerpt: string }[];
    web_note?: string;
  }> {
    return apiFetch('/api/guide-next-question', { method: 'POST', body: JSON.stringify(req) });
  },

  async guideQuestions(req: { objective: string; model?: string }): Promise<GuideQuestionsResponse> {
    return apiFetch('/api/guide-questions', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async auditFindings(req: AuditFindingsRequest): Promise<AuditFindingsResponse> {
    return apiFetch('/api/audit-findings', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async applyAudit(req: ApplyAuditRequest): Promise<IterationFromConversationResponse> {
    return apiFetch('/api/apply-audit', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  /**
   * Apply accepted recommendations to a stage's artifact. 1 LLM call. FR-09.
   *
   * Deliberately not `applyAudit`, which runs the four-call iteration pipeline
   * and scores the result against `inputs.objective` — the wrong bar for a
   * stage artifact, and three discarded results.
   *
   * Interruptible for the same reason drafting and evaluation are: a response
   * landing on a stage the user has left is worse than no response.
   */
  async applyRecommendations(
    req: ApplyRecommendationsRequest,
    signal?: AbortSignal
  ): Promise<ApplyRecommendationsResponse> {
    return apiFetch('/api/apply-recommendations', {
      method: 'POST',
      body: JSON.stringify(req),
      signal,
    });
  },

  async runSelfAudit(req: {
    inputs: PMInput;
    iterations: Iteration[];
    model?: string;
  }): Promise<{ audit: string }> {
    return apiFetch('/api/run-self-audit', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async hardResetLessons(req: {
    inputs: PMInput;
    iterations: Iteration[];
    model?: string;
  }): Promise<{ lessons: string }> {
    return apiFetch('/api/hard-reset-lessons', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async formatSummary(req: {
    inputs: PMInput;
    iterations: Iteration[];
  }): Promise<{ summary: string }> {
    return apiFetch('/api/format-summary', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  async exportSession(req: {
    inputs: PMInput;
    iterations: Iteration[];
    model?: string;
  }): Promise<{ json: string }> {
    return apiFetch('/api/export-session', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  },

  // --- Go mode (B2). Stateless model calls; the loop persists every step itself.

  async agentNextAction(req: NextActionRequest, signal?: AbortSignal): Promise<NextActionResponse> {
    return apiFetch('/api/agent/next-action', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /** Judge each item in a pasted batch against the criteria, on the scale (25 Oct). Saves nothing. */
  async assessBatch(
    req: {
      inputs: PMInput;
      digest: import('@/lib/workflow/digest').StageDigest;
      scale: { levels: { value: string; label: string; meaning: string }[] };
      text: string;
      stage_hint?: string;
      already?: string[];
      /** The rows sent are the table's own, judged again after another row was revised (L-330). */
      rejudge?: boolean;
      model?: string;
      web_access?: 'on' | 'off';
    },
    signal?: AbortSignal
  ): Promise<import('@/lib/workflow/web-found').WebUse & {
    items: { id: string; subject: string; verdict: string; rationale: string; evidence: string; gaps: string; revises?: string }[];
    ungraded: number;
    not_assessed: number;
    /** The first line of the first item not judged, as pasted; '' when it is not in the paste (15 Nov). */
    next_from?: string;
    /** Items already in the table, left out. */
    already_in_table?: number;
    finish_reason: string;
    model_used: string;
  }> {
    return apiFetch('/api/assess-batch', { method: 'POST', body: JSON.stringify(req), signal });
  },

  async agentTriage(
    req: {
      inputs: PMInput;
      state: AgentStateDigest;
      items: Record<string, string>[];
      statuses: { value: string; label: string; requires_reason: boolean }[];
      model?: string;
      /** 'propose': a status for each row of a check table, which the user confirms (3 Oct). */
      mode?: 'triage' | 'propose';
    },
    signal?: AbortSignal
  ): Promise<{ decisions: { id: string; status: string; reason: string }[]; model_used: string }> {
    return apiFetch('/api/agent/triage', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /** Which finished stages relied on what changed in the brief (5 Oct). Writes nothing. */
  async assessChange(req: {
    /** A brief field, or `earlier_stage` with the stage named in `label`. */
    field: string; label?: string; before: string; after: string;
    stages: { stage_id: string; label: string; summary: string; figures: string[]; computed: boolean; checks?: string; asked?: string }[];
    model?: string;
  }): Promise<{ kind: 'fact' | 'intent' | 'wording'; affected: { stage_id: string; reason: string }[]; calculations_hold: boolean }> {
    return apiFetch('/api/assess-change', { method: 'POST', body: JSON.stringify(req) });
  },

  /** Read each found source's abstract and judge it against its row (5 Oct). Stores nothing. */
  async agentVerifySources(
    req: { inputs: PMInput; sources: { id: string; claim: string; link: string }[]; model?: string },
    signal?: AbortSignal
  ): Promise<{ verdicts: import('@/lib/workflow/lookup').SourceVerdict[]; model_used: string }> {
    return apiFetch('/api/agent/verify-sources', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * Whether the objective is met by what the project holds, before Go may say
   * so (6 Oct, email 13). Commits nothing.
   */
  /** Does a question Go wants to ask need the user at all? Answers "ask" on any failure. */
  async agentScreenQuestion(
    req: { inputs: PMInput; question: string; stage_label: string; earlier_stages: string[]; reserved_approvals: string[]; delegation: string[]; model?: string },
    signal?: AbortSignal
  ): Promise<QuestionScreen> {
    return apiFetch('/api/agent/screen-question', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * The options a stage puts to the user for one approval, each with the
   * passage that states it (12 Nov). None on any failure: the plain approval
   * is shown then.
   */
  /** Whether a version proposes any new commitment (18 Nov). "None" only with a passage of it; any failure is "proposes". */
  async agentCheckCommitments(
    req: { criterion: string; stage_label: string; content: string; supplied: string },
    signal?: AbortSignal
  ): Promise<{ proposes: boolean; quote: string }> {
    return apiFetch('/api/agent/check-commitments', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /** Which reserved approvals the user's own words hand to Go (19 Nov); each with the sentence that does. */
  async agentApprovalDelegated(
    req: { inputs: PMInput; approvals: { id: string; label: string; stage_label: string }[]; delegation: string[] },
    signal?: AbortSignal
  ): Promise<{ approvals: { id: string; quote: string }[] }> {
    return apiFetch('/api/agent/approval-delegated', { method: 'POST', body: JSON.stringify(req), signal });
  },

  async agentDecisionOptions(
    req: { inputs: PMInput; approval: string; stage_label: string; content: string; model?: string },
    signal?: AbortSignal
  ): Promise<{ question: string; options: { label: string; quote: string; fails?: { requirement: string; quote: string } | null }[] }> {
    return apiFetch('/api/agent/decision-options', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * A choice the stage's text leaves open that the user's own words keep for them, with the
   * options the text lays out (4 Dec, L-422). Asked before the document's approval; nothing on
   * any failure.
   */
  async agentOpenChoice(
    req: { inputs: PMInput; stage_label: string; content: string; stop_conditions: string[]; model?: string },
    signal?: AbortSignal
  ): Promise<{ question: string; kept_by: string; pending: string; options: { label: string; quote: string; fails?: { requirement: string; quote: string } | null }[] }> {
    return apiFetch('/api/agent/open-choice', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * Which of the things waiting on the user one answer would settle together,
   * each group with the one question to ask (12 Nov). No groups on any failure.
   */
  async agentGroupQuestions(
    req: { inputs: PMInput; items: { id: string; stage: string; text: string }[]; model?: string },
    signal?: AbortSignal
  ): Promise<{ groups: { ids: string[]; question: string; choices: string[] }[] }> {
    return apiFetch('/api/agent/group-questions', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * Which statements made lower down disagree with a rule a folder above hands
   * down (24 Nov). Finds nothing on any failure.
   */
  async inheritedMismatches(
    req: {
      rules: { id: string; statement: string; scope?: string; required?: boolean }[];
      statements: { id: string; statement: string; place?: string; kind?: 'new' | 'below' }[];
      model?: string;
    },
    signal?: AbortSignal
  ): Promise<{ mismatches: { rule_id: string; statement_id: string; rule_quote: string; statement_quote: string; explanation?: string }[]; checked?: boolean }> {
    return apiFetch('/api/inherited-mismatches', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * Which stages of a project depend on two instructions the user has not
   * chosen between (24 Nov). Names none on any failure.
   */
  async agentStagesConcerned(
    req: { rule: string; statement: string; explanation?: string; stages: { id: string; label: string; instruction?: string }[]; model?: string },
    signal?: AbortSignal
  ): Promise<{ stages: { stage_id: string; quote: string }[]; checked?: boolean }> {
    return apiFetch('/api/agent/stages-concerned', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /** Which of a review's decided findings no longer apply to the text it reviews now (L-374). */
  async findingsStillApply(
    req: { stage_label: string; text: string; findings: { id: string; text: string }[]; model?: string },
    signal?: AbortSignal
  ): Promise<{ resolved: { id: string; quote: string }[] }> {
    return apiFetch('/api/agent/findings-still-apply', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * Which open findings the user's own words have settled: the note on the
   * finding, or a fact or decision they stated (12 Nov). Settles nothing on
   * any failure.
   */
  async agentSettles(
    req: { inputs: PMInput; items: { id: string; stage: string; text: string; note: string }[]; statements: { id: string; text: string }[]; model?: string },
    signal?: AbortSignal
  ): Promise<{ settled: { id: string; by: string; quote: string; why?: string }[] }> {
    return apiFetch('/api/agent/settles', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * Whether the user's recorded words ask for a new workflow stage, and where (L-441): the fallback when
   * the browser's own reading (`stagePlacementAskedFor`) found none. Names nothing on any failure.
   */
  agentStageRequest(
    req: { texts: string[]; stages: string[] },
    signal?: AbortSignal
  ): Promise<{ stage: { title: string; after: string; before: string; quote: string } | null }> {
    return apiFetch('/api/agent/stage-request', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * Why each task the work moved past was closed (L-315): done (a fact reports
   * it), replaced, or reworded, each with words found where it says. The tasks
   * are already being retired; any failure labels nothing.
   */
  async agentTaskOutcomes(
    req: { objective: string; tasks: { id: string; text: string; stage: string; current: string }[]; facts: { id: string; text: string }[]; model?: string },
    signal?: AbortSignal
  ): Promise<{ outcomes: { id: string; outcome: 'done' | 'replaced' | 'reworded' | 'gone'; quote?: string; now?: string }[] }> {
    return apiFetch('/api/agent/task-outcomes', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * Which sections of a reopened manuscript the reason concerns, and whether the
   * change is already in them (17 Nov). `checked: false` means no answer was had,
   * never "rewrite everything".
   */
  async agentSectionsToRepair(
    req: { reason: string; superseded: { was: string; now: string }[]; sections: { id: string; title: string; excerpt: string }[]; model?: string },
    signal?: AbortSignal
  ): Promise<{ checked: boolean; already_done: boolean; sections: { id: string; why?: string }[]; note?: string }> {
    return apiFetch('/api/agent/sections-to-repair', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /** L-65: is a claim the answer makes about the saved record borne out by it? Fails open. */
  async agentCheckAnswer(
    req: { question: string; answer: string; documents: { label: string; version?: number | null; text: string }[]; model?: string },
    signal?: AbortSignal
  ): Promise<AnswerContradiction & { contradicts: boolean }> {
    return apiFetch('/api/agent/check-answer', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * Whether the finished deliverable carries the accepted findings and holds
   * together (1 Nov). One call, a check: it writes nothing.
   */
  async agentCheckDeliverable(
    req: {
      inputs: PMInput;
      deliverable_label: string;
      content: string;
      accepted: { id: string; stage_label: string; finding: string; suggested_change: string; length_decided?: string }[];
      /** What code counted on the deliverable (12 Nov): its length is judged from these. */
      measured?: MeasuredLine[];
      tables?: { label: string; rows: string }[];
      /** Passages the document's own review note quotes that the rest of it does not hold (5 Nov). */
      note_quotes?: string[];
      model?: string;
    },
    signal?: AbortSignal
  ): Promise<{
    findings: { id: string; verdict: 'carried' | 'not_carried' | 'not_applicable'; quote: string; note: string }[];
    contradictions: { rule_quote: string; conflicts_quote: string; problem: string; fix: string }[];
    read_chars?: number;
    total_chars?: number;
    model_used: string;
  }> {
    return apiFetch('/api/agent/check-deliverable', { method: 'POST', body: JSON.stringify(req), signal });
  },

  async agentAssessObjective(
    req: {
      inputs: PMInput;
      deliverable_label: string;
      content: string;
      steps: { action_key: string; execution_label: string | null; output: string }[];
      success_criterion?: string;
      /** What the project's own checks hold as still unmet (C2). */
      failed_checks?: string[];
      /** Requirements code measured and found met, with the count (11 Oct). */
      measured?: string[];
      /** Earlier versions the text cites, with their rows' decisions (19 Oct). */
      history?: string[];
      /** Each stage's label and how many versions it has saved. */
      known_versions?: Record<string, number>;
      /** A round check: the stage that writes the deliverable next. */
      later_stage?: string;
      /** The project's data files, by name and columns (25 Oct). */
      data_files?: import('@/lib/workflow/digest').DataFileBrief[];
      /** Sections an approval names in an earlier version, compared in code with this text (L-329). */
      compared?: { section: string; line: string; identical: boolean; version: number }[];
      model?: string;
    },
    signal?: AbortSignal
  ): Promise<import('@/lib/workflow/objective').ObjectiveAssessment & { model_used: string }> {
    return apiFetch('/api/agent/assess-objective', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * Search the public web for the project (20 Oct): a summary and the search's
   * own sources, for the browser to save. Refused (403) unless `web_access` is "on".
   */
  async agentWebSearch(
    req: {
      inputs: PMInput;
      query: string;
      purpose?: string;
      web_access: 'on' | 'off';
      max_results?: number;
      model?: string;
      /** Who wrote the query. Go's is rewritten from the person's own words while the project holds account items (L-200). */
      asked_by?: 'user' | 'go';
      /** The stage Go is on, by its label. */
      stage?: string;
    },
    signal?: AbortSignal
  ): Promise<{ summary: string; sources: { url: string; title: string; excerpt: string }[]; model_used: string; query_used?: string }> {
    return apiFetch('/api/agent/web-search', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /** The facts attached documents state, each quoted from its source (7 Oct, L-51). Records nothing. */
  async agentExtractFacts(
    req: { inputs: PMInput; sources: { id: string; label: string; text: string }[]; model?: string },
    signal?: AbortSignal
  ): Promise<{ facts: { statement: string; subject: string; kind: 'fact' | 'requirement'; source_id: string; quote: string }[]; model_used: string }> {
    return apiFetch('/api/agent/extract-facts', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /** Whether a stage's text satisfies a routine approval, before Go commits it (5 Oct). Commits nothing. */
  async agentCheckCriterion(
    req: { inputs: PMInput; stage_label: string; criterion: string; content: string; measured?: { label: string; value: string; met: boolean | null }[]; findings_table?: boolean; history?: string[]; model?: string },
    signal?: AbortSignal
  ): Promise<{ met: boolean; reason: string; model_used: string }> {
    return apiFetch('/api/agent/check-criterion', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /** Q3a: the package for an expert's judgment, from the saved record. 1 LLM call; commits nothing. */
  async agentExpertPackage(
    req: {
      inputs: PMInput;
      issue: string;
      stage_label: string;
      documents: { label: string; text: string; executed: boolean }[];
      model?: string;
      web_access?: 'on' | 'off';
    },
    signal?: AbortSignal
  ): Promise<import('@/lib/agent/expert').ExpertPackage & { model_used: string } & import('@/lib/workflow/web-found').WebUse> {
    return apiFetch('/api/agent/expert-package', { method: 'POST', body: JSON.stringify(req), signal });
  },

  async agentReason(
    req: { inputs: PMInput; state: AgentStateDigest; action_key: string; params: Record<string, unknown>; model?: string; web_access?: 'on' | 'off' },
    signal?: AbortSignal
  ): Promise<AgentTextResponse> {
    return apiFetch('/api/agent/reason', { method: 'POST', body: JSON.stringify(req), signal });
  },

  async agentWriteCode(
    req: {
      inputs: PMInput; state: AgentStateDigest; goal: string; kind: 'computation' | 'simulation'; model?: string;
      /** What the project's recent clean runs printed, newest first. */
      earlier_runs?: { when: string; stdout: string }[];
    },
    signal?: AbortSignal
  ): Promise<WriteCodeResponse> {
    return apiFetch('/api/agent/write-code', { method: 'POST', body: JSON.stringify(req), signal });
  },

  async agentInterpretResult(
    req: {
      inputs: PMInput;
      state: AgentStateDigest;
      sandbox_run_id: string;
      code: string;
      stdout: string;
      stderr: string;
      exit_code: number | null;
      model?: string;
    },
    signal?: AbortSignal
  ): Promise<AgentTextResponse> {
    return apiFetch('/api/agent/interpret-result', { method: 'POST', body: JSON.stringify(req), signal });
  },

  /**
   * Run code in the sandbox (B3). Same-origin Next route, not FastAPI: it
   * writes the trusted sandbox_runs row with the service role.
   */
  async runSandbox(
    req: { project_id: string; run_id: string; step_id: string; code: string; kind: 'computation' | 'simulation' },
    signal?: AbortSignal
  ): Promise<SandboxRunResponse> {
    const { data } = await createClient().auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error('You are signed out. Sign in again to run code.');
    const res = await fetch('/api/sandbox/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(req),
      signal,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(body.error || `Code execution failed (${res.status}).`), { status: res.status });
    return body as SandboxRunResponse;
  },

  /** PM-24: does this instruction contradict the objective, a decision, or another instruction? */
  async checkConflicts(req: {
    inputs: PMInput;
    instruction: string;
    decisions: { id: string; text: string }[];
    other_instructions: { id: string; text: string }[];
    stage?: { label: string; instruction: string };
    model?: string;
  }): Promise<{ conflicts: { kind: 'objective' | 'constraint' | 'decision' | 'fact' | 'instruction'; with_id: string; with_text: string; explanation: string; keep_label?: string; override_label?: string; resolution?: string; protects_approval?: boolean; instruction_authorised?: boolean; authority_quote?: string; from_request?: boolean; request_quote?: string; approver?: string }[] }> {
    return apiFetch('/api/check-conflicts', { method: 'POST', body: JSON.stringify(req) });
  },

  async getModels(): Promise<{ models: Array<{ id: string; name: string; context_length: number }> }> {
    return apiFetch('/api/models');
  },

  async getModes(): Promise<Record<string, ModeConfig>> {
    return apiFetch('/api/modes');
  },
};

export type { ChatMessage };

/** What a saved document says that an answer contradicts (L-65), with its verbatim quote. */
export interface AnswerContradiction {
  document: string;
  version?: number | null;
  quote: string;
  claim: string;
  explanation: string;
}
