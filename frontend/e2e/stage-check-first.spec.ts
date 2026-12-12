import { expect, test } from '@playwright/test';

import { dismissBetaNotice, serviceSelect, transitionBar } from './helpers';

/**
 * L-507 (a client's Silver Alder, 11 Dec): Go judged the objective met on a version no stage check had read, and the
 * header said "v5 not checked yet". When Go calls the objective met on a version with no check of its own, the stage
 * check runs on that version first, and the header names both checks. The scripted planner goes straight to
 * completion, so nothing else has checked the deliverable first.
 */
test('the objective is judged only on a version its stage check has read, and the header names both', async ({ page }) => {
  test.setTimeout(240_000);
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(name) });

  await page.goto('/projects/new?goal=' + encodeURIComponent(
    'A one-page memo recommending whether our 12-person team should move from Slack to Teams; budget $8,000/yr [[mock:plan=declare_objective_complete]]'
  ));
  await dismissBetaNotice(page);
  await page.getByRole('button', { name: /I know what I want to do/ }).click();
  await page.getByRole('radio', { name: /^Single output/ }).click();
  await page.getByRole('button', { name: 'Start Single output' }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  const id = page.url().split('/').at(-1)!;

  const bar = transitionBar(page);
  for (const next of ['Review the plan', 'Output and evaluation']) {
    const primary = bar.getByRole('button', { name: /^(Continue|Mark complete and continue) to/ });
    await expect(primary).toBeVisible({ timeout: 30_000 });
    await primary.click();
    await expect(page.getByRole('heading', { name: next })).toBeVisible();
  }
  await expect(page.getByText('Mock output').first()).toBeVisible({ timeout: 30_000 });

  const [output] = await serviceSelect('artifacts', `project_id=eq.${id}&stage_id=eq.output&select=id`);
  const headOf = async () => (await serviceSelect('artifact_versions', `artifact_id=eq.${output.id}&select=id,version_number&order=version_number.desc&limit=1`))[0];
  const before = await headOf();
  const checkedBefore = await serviceSelect('evaluations', `version_id=eq.${before.id}&select=id`);
  console.log(`checks on Output v${before.version_number} before Go: ${checkedBefore.length}`);
  await shot('01-before-go.png');

  const panel = page.getByRole('region', { name: 'Go mode' }).first();
  await panel.getByRole('button', { name: 'Let Go run this' }).click();
  await expect.poll(async () => {
    const [run] = await serviceSelect('agent_runs', `project_id=eq.${id}&select=status&order=created_at.desc&limit=1`);
    return run && run.status !== 'running' ? run.status : 'running';
  }, { timeout: 150_000 }).not.toBe('running');

  const [run] = await serviceSelect('agent_runs', `project_id=eq.${id}&select=id,status,stop_reason&order=created_at.desc&limit=1`);
  const steps = await serviceSelect('agent_steps', `run_id=eq.${run.id}&select=action_key,status&order=idx`);
  console.log(`go run ${run.status}: ${steps.map((s: { action_key: string; status: string }) => `${s.action_key}:${s.status}`).join(', ')}`);
  // Go went straight to the objective: no evaluate step of its own.
  expect(steps.some((s: { action_key: string }) => s.action_key === 'evaluate_stage')).toBe(false);

  // The version the objective was judged on has a stage check saved on it.
  const assessed = await serviceSelect('workflow_events', `project_id=eq.${id}&type=eq.objective_assessed&select=payload&order=created_at.desc&limit=1`);
  expect(assessed.length).toBe(1);
  const basis = assessed[0].payload.basis as { stage_id: string; version_id: string; version_number: number };
  expect(basis.stage_id).toBe('output');
  const checked = await serviceSelect('evaluations', `version_id=eq.${basis.version_id}&select=id,created_at`);
  expect(checked.length).toBeGreaterThan(0);
  console.log(`objective judged on Output v${basis.version_number}; stage checks on it: ${checked.length}`);

  // After a reload the header names both checks, each with the version it read.
  await page.reload();
  await page.getByRole('button', { name: /^Output/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Output and evaluation' })).toBeVisible({ timeout: 30_000 });
  const header = page.locator('[data-checks-on-stage]').first();
  await expect(header).toBeVisible();
  await expect(header).toContainText(`v${basis.version_number}`);
  await expect(header).toContainText('Stage check');
  console.log(`header: ${(await header.innerText()).replace(/\s+/g, ' ')}`);
  await header.scrollIntoViewIfNeeded();
  await shot('02-header-both-checks.png');
});
