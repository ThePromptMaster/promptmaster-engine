import { expect, test } from '@playwright/test';

import { checkStage, createProject, criterion, serviceSelect, stageArtifact } from './helpers';

/**
 * 10 Dec hand pass on production (Oak Hall f356d2ad): Final handoff v12 was saved in one tab while another still
 * showed Go's card for v11 as "the current version". Approve and resume in that tab recorded an approval on v11,
 * four seconds after v12, and closed the stage on it. The page's own gate compared the press with the page's own
 * copy, which did not know v12 existed. The database refuses an approval of a version that is no longer the
 * stage's newest, and the page names the newer version and reloads (L-488).
 */
test('an approval pressed on a page that has not seen the newer version records nothing', async ({ page, context }) => {
  test.setTimeout(150_000);
  const id = await createProject(page, { workflow: 'Research', name: 'E2E stale approval', objective: 'Why pendulum clocks drift in summer' });
  await expect(stageArtifact(page)).toContainText('Mock', { timeout: 30_000 });
  await checkStage(page);
  await expect.poll(async () => (await serviceSelect('evaluations', `project_id=eq.${id}&select=id`)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  const box = criterion(page, 'I can say what would count as an answer').getByRole('checkbox');
  await expect(box).toBeEnabled({ timeout: 30_000 });

  // Another tab saves v2 by hand. This page is not told.
  const other = await context.newPage();
  await other.goto(`/projects/${id}`);
  const work = stageArtifact(other);
  await expect(work).toContainText('Mock', { timeout: 30_000 });
  await work.getByRole('button', { name: 'Edit' }).click();
  await work.getByRole('textbox').fill('Why pendulum clocks run slow in summer: the rod lengthens as it warms.');
  await work.getByRole('button', { name: 'Save as new version' }).click();
  await expect.poll(async () => (await serviceSelect('artifact_versions', `project_id=eq.${id}&select=version_number&order=version_number.desc&limit=1`))[0]?.version_number, { timeout: 15_000 }).toBe(2);
  await other.close();

  await box.click();
  await expect(page.getByText('v1 is no longer current: v2 was saved since. Open v2 to approve it.')).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: test.info().outputPath('01-stale-press-refused.png'), fullPage: true });
  expect(await serviceSelect('workflow_events', `project_id=eq.${id}&type=eq.approval_given&select=id`)).toEqual([]);
  expect((await serviceSelect('projects', `id=eq.${id}&select=manual_checks`))[0].manual_checks?.['q.answerable']).not.toBe(true);
  // The page reads the stage again: v2 is what it shows now.
  await expect(stageArtifact(page)).toContainText('the rod lengthens as it warms', { timeout: 15_000 });
});
