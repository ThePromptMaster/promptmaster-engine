import { expect, test } from '@playwright/test';

import { createProject, pressTransition } from './helpers';

/**
 * H2b — the chat opens on the question the page poses (3 Oct call: a chat
 * that "knows when it's directed", like Copilot). No model call until one is
 * pressed.
 */
test('the side chat offers the page’s own questions, and one press asks it', async ({ page }) => {
  await createProject(page, { workflow: 'Book', name: 'E2E chat starters', objective: 'A short book about lions' });
  await expect(page.getByText('Mock output').first()).toBeVisible();
  const chat = page.getByRole('region', { name: 'Side chat' });
  const starters = chat.getByRole('group', { name: 'Suggested questions' });
  await expect(starters.getByRole('button')).toHaveText([
    'What is the weakest part of this draft?',
    'Does this still serve the objective?',
    'Is this ready for Audience?',
  ]);
  await page.screenshot({ path: test.info().outputPath('01-chat-starters.png'), fullPage: true });

  await starters.getByRole('button', { name: 'What is the weakest part of this draft?' }).click();
  await expect(chat.getByText('Mock reply: it reads well, but three things would help.')).toBeVisible({ timeout: 30_000 });
  await expect(starters).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('02-asked.png'), fullPage: true });
});

/**
 * Sean, 8 Dec: "when in outline mode, a suggestion of what the next prompt could be that the user may want
 * to use". On an outline, the chat keeps offering what to ask next after each reply; a press fills the box.
 */
test('on an outline the side chat suggests what to ask next, and a press puts it in the box', async ({ page }) => {
  test.setTimeout(300_000);
  await createProject(page, { workflow: 'Book', name: 'E2E outline next questions', objective: 'A short book about lions' });
  await expect(page.getByText('Mock output').first()).toBeVisible({ timeout: 30_000 });
  for (const heading of ['Audience', 'Positioning', 'Research', 'Outline']) {
    await pressTransition(page);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible({ timeout: 30_000 });
  }
  const chat = page.getByRole('region', { name: 'Side chat' });
  await page.getByRole('button', { name: 'Generate the outline' }).first().click();
  // An outline generated but not yet saved has sections: the chat asks about it, not what it should hold.
  const starters = chat.getByRole('group', { name: 'Suggested questions' });
  const covers = 'Does this outline cover everything the objective promises?';
  await expect(starters.getByRole('button').first()).toHaveText(covers, { timeout: 30_000 });
  await starters.getByRole('button', { name: covers }).click();
  await expect(chat.getByText('Mock reply: it reads well, but three things would help.')).toBeVisible({ timeout: 30_000 });

  const next = chat.getByRole('group', { name: 'You could ask next' });
  await expect(next.getByRole('button').first()).toHaveText('Which section is weakest or most out of place?');
  await expect(next.getByRole('button', { name: covers })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('03-outline-next.png'), fullPage: true });
  await next.getByRole('button', { name: 'Which section is weakest or most out of place?' }).click();
  await expect(chat.getByLabel('Ask a question')).toHaveValue('Which section is weakest or most out of place?');
  // Nothing was asked for the user: one reply in the thread.
  await expect(chat.getByText('Mock reply: it reads well, but three things would help.')).toHaveCount(1);
});
