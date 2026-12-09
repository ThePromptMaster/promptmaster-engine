/**
 * My presets (L-482; the client, 6 Dec: "save the roles, constraints and output formats I use, and the
 * combinations of them, and use them in any project"). Pure.
 *
 * A preset is the user's own row (`user_presets`, or `custom_modes` for a role). Applying one is an edit to the
 * brief like any other: it goes through the project's patch, so finished work is checked against it by the
 * ordinary brief-change path (`use-brief-change.ts`), and nothing here decides what that reopens. The preview
 * shows each field before and after, from the same function that makes the patch, so what is shown is what is
 * applied. What a version recorded is copied into `inputs_used.settings` when it is saved, so changing or
 * archiving a preset later never changes an earlier record.
 */
import type { ModeType } from '@/types';

export type PresetType = 'constraint' | 'format' | 'audience' | 'combo';

export interface PresetRole {
  /** A built-in mode, or 'custom' with the user's own role's words. */
  mode: ModeType;
  name: string;
  preamble?: string;
  tone?: string;
  custom_id?: string;
}

export interface Preset {
  id: string;
  type: PresetType;
  /** The text a constraint, format or audience preset adds; a combination's name. */
  label: string;
  /** A display name; the label when none. */
  name: string | null;
  payload: { constraints?: string; output_format?: string; audience?: string; role?: PresetRole | null };
  archived_at: string | null;
}

export interface PresetFields {
  constraints?: string;
  output_format?: string;
  audience?: string;
  role?: PresetRole | null;
}

/**
 * The fields a preset sets. A constraint adds to the constraints; a format replaces the output format; an audience
 * is added as one more audience, a line of its own (L-499, the client, 8 Dec: "Could audience use the presets? You
 * could have multiple audiences too perhaps?").
 */
export function presetFields(p: Pick<Preset, 'type' | 'label' | 'payload'>): PresetFields {
  if (p.type === 'constraint') return { constraints: p.label };
  if (p.type === 'format') return { output_format: p.label };
  if (p.type === 'audience') return { audience: p.label };
  return {
    ...(p.payload.constraints?.trim() ? { constraints: p.payload.constraints.trim() } : {}),
    ...(p.payload.output_format?.trim() ? { output_format: p.payload.output_format.trim() } : {}),
    ...(p.payload.audience?.trim() ? { audience: p.payload.audience.trim() } : {}),
    ...(p.payload.role ? { role: p.payload.role } : {}),
  };
}

/** The audiences a brief names: one per line, blanks and bullets left out. */
export function audiencesOf(text: string | null | undefined): string[] {
  return (text ?? '')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean);
}

/** The placeholder a new project's audience holds until someone says who reads it. */
const NO_AUDIENCE_YET = /^(?:general|general audience|n\/?a|none|-)$/i;

/**
 * The audience with one more added: its own line, unless the brief already names it. A brief that only says
 * "General" is replaced rather than kept beside a real audience.
 */
export function withAudience(current: string, added: string): string {
  const a = added.trim();
  if (!a) return current;
  const now = audiencesOf(current);
  if (now.some((x) => norm(x) === norm(a))) return current;
  if (!now.length || (now.length === 1 && NO_AUDIENCE_YET.test(now[0]))) return a;
  return `${current.trimEnd()}\n${a}`;
}

export const presetName = (p: Pick<Preset, 'name' | 'label'>): string => (p.name?.trim() || p.label).replace(/\s+/g, ' ').slice(0, 80);

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Constraints with a preset's added: a new line, unless the constraints already say it. A constraint is a rule,
 * and the rules already there stay ("use only attached sources" is added beside them, never over them).
 */
export function withConstraint(current: string, added: string): string {
  const a = added.trim();
  if (!a) return current;
  if (norm(current).includes(norm(a))) return current;
  return current.trim() ? `${current.trimEnd()}\n${a}` : a;
}

export interface PreviewRow {
  field: 'constraints' | 'output_format' | 'audience' | 'role';
  now: string;
  after: string;
  changed: boolean;
}

/** What applying the fields would change, field by field, and the patch that does it. */
export function applyPreview(
  project: { constraints: string; output_format: string; audience?: string; mode: ModeType; custom_name?: string | null; stage_modes?: 'stage' | 'project' | null },
  fields: PresetFields,
  opts: { withRole: boolean; roleNow: string }
): { rows: PreviewRow[]; patch: Record<string, unknown> } {
  const rows: PreviewRow[] = [];
  const patch: Record<string, unknown> = {};
  if (fields.audience !== undefined) {
    const now = project.audience ?? '';
    const after = withAudience(now, fields.audience);
    rows.push({ field: 'audience', now, after, changed: after !== now });
    if (after !== now) patch.audience = after;
  }
  if (fields.constraints !== undefined) {
    const after = withConstraint(project.constraints ?? '', fields.constraints);
    rows.push({ field: 'constraints', now: project.constraints ?? '', after, changed: after !== (project.constraints ?? '') });
    if (after !== (project.constraints ?? '')) patch.constraints = after;
  }
  if (fields.output_format !== undefined) {
    const after = fields.output_format.trim();
    rows.push({ field: 'output_format', now: project.output_format ?? '', after, changed: after !== (project.output_format ?? '').trim() });
    if (after !== (project.output_format ?? '').trim()) patch.output_format = after;
  }
  if (fields.role && opts.withRole) {
    const r = fields.role;
    const changed = opts.roleNow !== r.name;
    rows.push({ field: 'role', now: opts.roleNow, after: r.name, changed });
    if (changed) {
      Object.assign(patch, r.mode === 'custom'
        ? { mode: 'custom', stage_modes: 'project', custom_name: r.name, custom_preamble: r.preamble ?? '', custom_tone: r.tone ?? '' }
        : { mode: r.mode, stage_modes: 'project' });
    }
  }
  return { rows, patch };
}

/**
 * The presets a project's brief holds now, by name, for the record a version keeps: a constraint preset whose
 * text the constraints contain, a format preset the output format is, a combination whose fields all hold.
 */
export function presetsInUse(
  project: { constraints?: string | null; output_format?: string | null; audience?: string | null },
  presets: readonly Preset[]
): string[] {
  const c = norm(project.constraints ?? '');
  const f = norm(project.output_format ?? '');
  const audiences = audiencesOf(project.audience).map(norm);
  const holds = (p: Preset) => {
    const fields = presetFields(p);
    const keys = [fields.constraints, fields.output_format, fields.audience].filter((x): x is string => typeof x === 'string' && Boolean(x.trim()));
    if (!keys.length) return false;
    return (fields.constraints === undefined || c.includes(norm(fields.constraints)))
      && (fields.output_format === undefined || f === norm(fields.output_format))
      && (fields.audience === undefined || audiences.includes(norm(fields.audience)));
  };
  return [...new Set(presets.filter((p) => !p.archived_at && holds(p)).map(presetName))].slice(0, 6);
}

/** The user's presets as last read in this tab, for the record a version keeps when it is saved. */
let known: readonly Preset[] = [];
export function rememberPresets(list: readonly Preset[]): void {
  known = list;
}
export function knownPresets(): readonly Preset[] {
  return known;
}
