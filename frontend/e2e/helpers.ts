import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, type Locator, type Page, type Route } from '@playwright/test';

import { supabaseEnv } from './env';

/** The first-visit beta notice covers the bottom of the page until acknowledged. */
export async function dismissBetaNotice(page: Page) {
  // Signed-in specs start with it dismissed (auth.setup.ts): it appears only
  // after hydration, so a check made straight away could miss it (24 Oct).
  const gotIt = page.getByRole('button', { name: 'Got it' });
  if (await gotIt.isVisible().catch(() => false)) await gotIt.click();
}

/** The user this run signed in as (created by global-setup). */
export function e2eUser(): { id: string; email: string; password: string } {
  return JSON.parse(readFileSync(path.join(__dirname, '.auth', 'user.json'), 'utf8'));
}

/**
 * Create a project through the real entry page (PM-09): say what you want,
 * take the recommended setup, pick the workflow the test needs, start.
 * Returns the project id.
 */
export async function createProject(
  page: Page,
  {
    workflow,
    name,
    objective,
    routine = 'ask',
  }: {
    workflow: 'Book' | 'Research' | 'Single output' | 'Exploration' | 'Assessment';
    name: string;
    objective: string;
    /**
     * Routine decisions the project starts with. New projects start on "Handle
     * them for me" since 20 Nov (L-264); the specs that use this helper were
     * written for projects that start on "Ask me", and keep it unless a spec
     * asks for the default. The insert is given the value, so the page loads
     * the project as it is stored.
     */
    routine?: 'ask' | 'default';
  }
): Promise<string> {
  const isProjectInsert = (url: URL) => url.pathname.endsWith('/rest/v1/projects');
  const startOnAsk = async (route: Route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.continue();
    const body = req.postDataJSON() as Record<string, unknown> | Record<string, unknown>[];
    const withAsk = (row: Record<string, unknown>) => ({ routine_decisions: 'ask', ...row });
    await route.continue({ postData: JSON.stringify(Array.isArray(body) ? body.map(withAsk) : withAsk(body)) });
  };
  if (routine === 'ask') await page.route(isProjectInsert, startOnAsk);
  await page.goto('/projects/new');
  await dismissBetaNotice(page);
  await page.getByLabel('What do you want to do or figure out?').fill(objective);
  await page.getByRole('button', { name: /I know what I want to do/ }).click();
  await expect(page.getByRole('heading', { name: 'Your setup' })).toBeVisible();
  await page.getByRole('radio', { name: new RegExp(`^${workflow}`) }).click();
  await page.getByLabel('Project name').fill(name);
  await page.getByRole('button', { name: /^Start / }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  if (routine === 'ask') await page.unroute(isProjectInsert, startOnAsk);
  return page.url().split('/').at(-1)!;
}

/** The bar at the foot of the current stage: status, "More", and one primary action (PM-06). */
export function transitionBar(page: Page) {
  return page.getByRole('group', { name: 'Stage actions' });
}

/**
 * Move to the next stage (or finish). Since PM-06 this is the primary button
 * only when moving on is the suggested next step; otherwise it is under More.
 * Moving past a required item is an override and needs a reason; the helper
 * gives one.
 */
export async function pressTransition(page: Page) {
  const bar = transitionBar(page);
  const name = /^(Continue to|Mark complete and continue to|Finish|Override and)/;
  const direct = bar.getByRole('button', { name });
  // While a stage drafts, moving on is under More; when the draft lands on a
  // stage that only frames the work, it becomes the primary and leaves More
  // (10 Oct). Whichever is there when we look is the one pressed.
  await expect(async () => {
    if (await direct.count()) {
      await direct.click({ timeout: 2_000 });
      return;
    }
    await bar.getByRole('button', { name: /^More/ }).click({ timeout: 2_000 });
    const item = page.getByRole('menuitem', { name });
    if (!(await item.count())) {
      await page.keyboard.press('Escape');
      throw new Error('Moving on is neither the primary nor under More yet');
    }
    await item.click({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  const reason = page.getByLabel('Reason for the override');
  if (await reason.isVisible().catch(() => false)) {
    await reason.fill('Moving on for now; will come back to it.');
    // The stage can settle while the note is open (a draft landing turns an
    // override into a plain move on), so whichever button is there is pressed.
    await page.getByRole('button', { name: /^(Override and continue|Move on)$/ }).first().click();
  }
  const moveOn = page.getByRole('button', { name: 'Move on' });
  if (await moveOn.isVisible().catch(() => false)) await moveOn.click();
  // PM-14: Finish shows what is being finished before it finishes.
  const summary = page.getByRole('region', { name: 'Finish the project' });
  if (await summary.isVisible().catch(() => false)) {
    // 6 Oct: finishing with work still open somewhere asks why.
    const why = summary.getByLabel('Why finish with work still open');
    if (await why.isVisible().catch(() => false)) await why.fill('Finishing for the test; the open items are known.');
    await summary.getByRole('button', { name: /^(Finish project|Finish anyway|Override and finish)$/ }).click();
  }
}

/**
 * Run the stage check. It is the primary button on a stage that produces the
 * work; on one that only frames it (an objective statement, a question, a
 * prompt) with its required items met, moving on leads and the check is under
 * More (10 Oct).
 */
export async function checkStage(page: Page) {
  const bar = transitionBar(page);
  const direct = bar.getByRole('button', { name: 'Check this stage' });
  if (await direct.count()) {
    await direct.click();
    return;
  }
  await bar.getByRole('button', { name: /^More/ }).click();
  await page.getByRole('menuitem', { name: /^Check this stage/ }).click();
}

/** Skip the current stage with a reason. */
export async function skipStage(page: Page, reason: string) {
  await transitionBar(page).getByRole('button', { name: /^More/ }).click();
  await page.getByRole('menuitem', { name: 'Skip this stage' }).click();
  await page.getByPlaceholder('Or write your own reason').fill(reason);
  await page.getByRole('button', { name: 'Skip stage' }).click();
}

/**
 * Write a row as the service role — what the job drain does server-side.
 * Local Supabase only (env.ts / global-setup refuse anything else).
 */
export async function serviceInsert(table: string, row: Record<string, unknown>) {
  const sb = supabaseEnv();
  const res = await fetch(`${sb.API_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: {
      apikey: sb.SERVICE_ROLE_KEY,
      Authorization: `Bearer ${sb.SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify(row),
  });
  if (!res.ok) throw new Error(`service insert into ${table} failed: ${res.status} ${await res.text()}`);
  return (await res.json())[0];
}

/** Read rows as the service role, for asserting on what the app actually wrote. */
export async function serviceSelect(table: string, query: string) {
  const sb = supabaseEnv();
  const res = await fetch(`${sb.API_URL}/rest/v1/${table}?${query}`, {
    headers: { apikey: sb.SERVICE_ROLE_KEY, Authorization: `Bearer ${sb.SERVICE_ROLE_KEY}` },
  });
  if (!res.ok) throw new Error(`service select on ${table} failed: ${res.status}`);
  return res.json();
}

/** Update rows as the service role (local only). Used to seed states a test starts from. */
export async function servicePatch(table: string, query: string, patch: Record<string, unknown>) {
  const sb = supabaseEnv();
  const res = await fetch(`${sb.API_URL}/rest/v1/${table}?${query}`, {
    method: 'PATCH',
    headers: {
      apikey: sb.SERVICE_ROLE_KEY,
      Authorization: `Bearer ${sb.SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`service patch on ${table} failed: ${res.status} ${await res.text()}`);
}

/**
 * Tick an approval and wait for it to be saved (L-460): a version no check has read is checked first, so the box
 * flips once the check passes, not on the click.
 */
export async function approve(box: Locator) {
  await box.click();
  await expect(box).toBeChecked({ timeout: 30_000 });
}

/** The exit-criteria row for one criterion, by its label (the row also carries detail text). */
export function criterion(page: Page, label: string) {
  const checklist = page.locator('section').filter({ has: page.getByRole('heading', { name: 'To finish this stage' }) });
  return checklist.getByRole('listitem').filter({ hasText: label });
}

/**
 * The current stage's artifact, for asserting on what was drafted. Scoped
 * because other surfaces (the collapsed project brief, recommendations) can
 * hold the same text hidden, and an unscoped getByText would match them first.
 */
export function stageArtifact(page: Page) {
  return page.getByRole('region', { name: / work$/ });
}
