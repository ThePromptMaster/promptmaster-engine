/**
 * My presets as rows (L-482): `user_presets` under its owner-only policy, and the user's own roles in
 * `custom_modes`. Archived, never deleted: `archived_at` hides a preset from the pickers and keeps it restorable.
 */
import { createClient } from './client';
import { rememberPresets, type Preset, type PresetType } from '@/lib/presets/presets';
import type { CustomMode } from '@/types';

const COLUMNS = 'id, type, label, name, payload, archived_at';

export async function listMyPresets(): Promise<Preset[]> {
  const supabase = createClient();
  const { data, error } = await supabase.from('user_presets').select(COLUMNS).order('created_at', { ascending: true });
  if (error) throw error;
  const list = ((data ?? []) as Preset[]).map((p) => ({ ...p, payload: p.payload ?? {}, name: p.name ?? null, archived_at: p.archived_at ?? null }));
  rememberPresets(list);
  return list;
}

export async function createMyPreset(
  userId: string,
  input: { type: PresetType; label: string; name?: string | null; payload?: Preset['payload'] }
): Promise<Preset> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('user_presets')
    .insert({ user_id: userId, type: input.type, label: input.label.trim(), name: input.name?.trim() || null, payload: input.payload ?? {} })
    .select(COLUMNS)
    .single();
  if (error || !data) throw error ?? new Error('Not saved');
  return data as Preset;
}

export async function updateMyPreset(id: string, input: { label: string; name?: string | null; payload?: Preset['payload'] }): Promise<Preset> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('user_presets')
    .update({ label: input.label.trim(), name: input.name?.trim() || null, ...(input.payload ? { payload: input.payload } : {}), updated_at: new Date().toISOString() })
    .eq('id', id)
    .select(COLUMNS)
    .single();
  if (error || !data) throw error ?? new Error('Not saved');
  return data as Preset;
}

export async function archiveMyPreset(id: string, archived: boolean): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from('user_presets').update({ archived_at: archived ? new Date().toISOString() : null }).eq('id', id);
  if (error) throw error;
}

export type MyRole = CustomMode & { archived_at?: string | null };

export async function listMyRoles(): Promise<MyRole[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('custom_modes')
    .select('id, user_id, name, preamble, tone, created_at, updated_at, archived_at')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as MyRole[];
}

export async function archiveMyRole(id: string, archived: boolean): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from('custom_modes').update({ archived_at: archived ? new Date().toISOString() : null }).eq('id', id);
  if (error) throw error;
}
