/**
 * L-482, the client's 6 Dec email: My presets (a constraint and a table format saved once), one applied to a
 * project only after its preview, the version's record keeping the brief it was written with; and the helper's
 * examples by industry and by task, with "Use this example" filling the start box and its stages.
 */
import { expect, test } from '@playwright/test';

import { createProject, dismissBetaNotice, e2eUser, serviceSelect } from './helpers';

const RULE = `Use only the attached sources (${Date.now()}).`;
const TABLE = `A table with one row per item: item, finding, evidence, source (${Date.now()}).`;

test('presets are saved once and applied to a project from their preview', async ({ page }) => {
  const me = e2eUser();
  await page.goto('/projects');
  await dismissBetaNotice(page);
  await page.getByRole('button', { name: 'My presets' }).click();
  const panel = page.getByRole('dialog', { name: 'My presets' });

  const add = async (section: string, text: string) => {
    await panel.locator(`[data-preset-section="${section}"]`).getByRole('button', { name: 'Add' }).click();
    const form = panel.locator('[data-preset-form]');
    await form.getByLabel('Text').fill(text);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(panel.locator(`[data-preset-section="${section}"]`)).toContainText(text);
  };
  await add('constraint', RULE);
  await add('format', TABLE);
  // Read each by its own label: the table's label has commas in it.
  const saved = async () => [
    ...(await serviceSelect('user_presets', `user_id=eq.${me.id}&label=eq.${encodeURIComponent(RULE)}&select=type,label,archived_at`)),
    ...(await serviceSelect('user_presets', `user_id=eq.${me.id}&label=eq.${encodeURIComponent(TABLE)}&select=type,label,archived_at`)),
  ];
  await expect.poll(saved, { timeout: 10_000 }).toMatchObject([{ type: 'constraint', label: RULE, archived_at: null }, { type: 'format', label: TABLE, archived_at: null }]);
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);

  const id = await createProject(page, { workflow: 'Single output', name: 'Preset target', objective: 'Compare three vendors for the warehouse scanners.' });
  const tools = page.locator('[data-preset-tools="output_format"]').first();
  await tools.getByRole('button', { name: 'Use a preset' }).click();
  await tools.locator(`[data-preset-pick="${TABLE.slice(0, 80)}"]`).click();
  const preview = page.locator('[data-preset-preview]');
  await expect(preview.locator('[data-preview-row="output_format"]')).toContainText(TABLE);
  // Only the format: the constraints are not part of it.
  await expect(preview.locator('[data-preview-row="constraints"]')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('preset-preview.png') });
  await preview.getByRole('button', { name: 'Apply' }).click();
  await expect.poll(async () => (await serviceSelect('projects', `id=eq.${id}&select=output_format`))[0]?.output_format).toBe(TABLE);
});

test('the helper offers examples by industry and by task, and Use this example fills the start box', async ({ page }) => {
  await page.goto('/projects');
  await dismissBetaNotice(page);
  await page.getByRole('button', { name: 'Help & examples' }).click();
  await page.locator('[data-open-examples]').click();
  const panel = page.locator('[data-examples-panel]');
  await expect(panel.locator('[data-example-group="pe"]')).toContainText('Private equity');
  await panel.getByRole('button', { name: 'Plan a rollout across sites' }).hover();
  await expect(panel.locator('[data-example-preview="ops_rollout"]')).toContainText('The go-live date moves');
  await panel.getByRole('tab', { name: 'By task' }).click();
  await expect(panel.locator('[data-example-group="check"]')).toContainText('Check figures');
  await page.screenshot({ path: test.info().outputPath('examples-by-task.png') });
  await panel.getByRole('button', { name: 'Plan a rollout across sites' }).click();
  await panel.getByRole('button', { name: 'Use this example' }).click();
  await expect(page).toHaveURL(/\/projects\/new$/);
  const box = page.getByLabel('What do you want to do or figure out?');
  await expect(box).toHaveValue(/Plan the rollout of the new system across our sites/);
  await expect(box).toHaveValue(/Use these stages: Scope, Timeline, Staffing, Rollout plan\./);
});
