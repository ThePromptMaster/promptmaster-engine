/**
 * The role the side chat thinks in (L-481, the client's 6 Dec email on roles: "Can I ask the side chat to
 * think as a Critic for one question, or as my own Mathematical Referee, without changing the project?").
 *
 * The chat thinks the way its stage is worked (`thinkingFor`) unless the user picks another role here, for
 * the next question or for this conversation. A pick changes only what the chat sends: never
 * `project.mode`, `stage_modes`, Ask/Change it, or Go's mode. Pure.
 */

import type { ModeType } from '@/types';
import type { Project } from '@/types/project';
import type { InputsUsed } from '@/lib/folders/inputs-used';

export interface ChatRolePick {
  mode: ModeType;
  /** The role's name as shown: a built-in mode's name, or the user's own role's. */
  name: string;
  /** The user's own role: how it thinks and its tone (`custom_modes`). */
  preamble?: string;
  tone?: string;
  customId?: string;
  /** For the next question only, or for this conversation until changed. */
  scope: 'next' | 'conversation';
}

/** Who chose the role a reply or version used. */
export type RoleChosenBy = 'stage' | 'project' | 'you';

export type RoleRecord = NonNullable<InputsUsed['role']>;

export interface RoleFields {
  mode: ModeType;
  custom_name?: string;
  custom_preamble?: string;
  custom_tone?: string;
}

/** What a chat request sends for the role: the mode, and for the user's own role its persona. */
export function roleFields(
  role: ChatRolePick | null | undefined,
  thinking: ModeType,
  project?: Pick<Project, 'mode'> & { custom_name?: string; custom_preamble?: string; custom_tone?: string }
): RoleFields {
  if (!role) {
    // The project's own persona keeps its fields (a custom project is never worked in another mode).
    if (thinking === 'custom' && project?.mode === 'custom') {
      return { mode: 'custom', custom_name: project.custom_name, custom_preamble: project.custom_preamble, custom_tone: project.custom_tone };
    }
    return { mode: thinking };
  }
  if (role.mode !== 'custom') return { mode: role.mode };
  return { mode: 'custom', custom_name: role.name, custom_preamble: role.preamble ?? '', custom_tone: role.tone ?? '' };
}

/** The role as recorded on a version made from the chat, and on each reply. */
export function roleRecord(role: ChatRolePick | null | undefined, thinking: ModeType, chosenBy: Exclude<RoleChosenBy, 'you'>, name: string): RoleRecord {
  if (!role) return { name, mode: thinking, chosen_by: chosenBy };
  return {
    name: role.name,
    mode: role.mode,
    chosen_by: 'you',
    ...(role.preamble ? { how: role.preamble.slice(0, 600) } : {}),
    ...(role.tone ? { tone: role.tone.slice(0, 200) } : {}),
  };
}

/** After a reply: a role picked for the next question only is put down; one for the conversation stays. */
export function afterReply(role: ChatRolePick | null): ChatRolePick | null {
  return role?.scope === 'next' ? null : role;
}

const storeKey = (projectId: string, stageId: string) => `pm.chatRole.${projectId}.${stageId}`;

/** A role kept for this stage's conversation, in this tab. */
export function readChatRole(projectId: string, stageId: string): ChatRolePick | null {
  try {
    const raw = sessionStorage.getItem(storeKey(projectId, stageId));
    const role = raw ? (JSON.parse(raw) as ChatRolePick) : null;
    return role && typeof role.name === 'string' && typeof role.mode === 'string' ? { ...role, scope: 'conversation' } : null;
  } catch {
    return null;
  }
}

export function writeChatRole(projectId: string, stageId: string, role: ChatRolePick | null): void {
  try {
    if (role) sessionStorage.setItem(storeKey(projectId, stageId), JSON.stringify(role));
    else sessionStorage.removeItem(storeKey(projectId, stageId));
  } catch {
    // A tab that cannot keep it still uses it until the page closes.
  }
}
