import { expect, test } from '@playwright/test';

import { createProject } from './helpers';

/**
 * 8 Dec hand pass, production: in a 768px desktop window beside the folders, a row's hover icons (use in, move,
 * copy, delete) kept 160px while hidden, and the title had 140px of a 420px row. A row too narrow for them offers
 * the one menu button a phone has; a wide one keeps the icons.
 */
test('a narrow window with a mouse: the row keeps its title, and its actions are one menu', async ({ page }) => {
  const name = 'E2E narrow window row with a longer title';
  await createProject(page, { workflow: 'Single output', name, objective: 'Write a short note on tea' });

  for (const width of [768, 820]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/projects');
    const card = page.getByRole('listitem').filter({ hasText: name }).first();
    await expect(card).toBeVisible();
    const title = (await card.getByText(name, { exact: true }).boundingBox())!;
    expect(title.width).toBeGreaterThan(200);
    await expect(card.getByRole('button', { name: `Make a copy of ${name}` })).toBeHidden();
    await expect(card.getByRole('button', { name: new RegExp(`^More.*${name}`) })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: test.info().outputPath(`01-narrow-list-${width}.png`) });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/projects');
  const card = page.getByRole('listitem').filter({ hasText: name }).first();
  await card.hover();
  await expect(card.getByRole('button', { name: `Make a copy of ${name}` })).toBeVisible();
  await expect(card.getByRole('button', { name: new RegExp(`^More.*${name}`) })).toBeHidden();
  await page.screenshot({ path: test.info().outputPath('02-wide-list-1440.png') });
});
