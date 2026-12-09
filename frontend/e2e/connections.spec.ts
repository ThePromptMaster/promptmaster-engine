import { expect, test, type Page } from '@playwright/test';

import { API_URL } from './env';
import { dismissBetaNotice, servicePatch, serviceSelect } from './helpers';

/**
 * Connected accounts (9 Nov: "no need to type anything or tap anything"), against
 * scripted accounts (COMPOSIO_MODE=mock): connect, open the page and let it read, see
 * what was read, start from a suggestion with its items, brief for a meeting, see and
 * remove what the project holds, let the side chat search, switch it off, add with no
 * press, and disconnect. An email's hidden instruction and its links never reach the screen.
 */

function calls(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith(API_URL)) seen.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  return seen;
}

test('connect, search everything, suggest, brief, chat and disconnect', async ({ page }) => {
  test.setTimeout(240_000);
  const seen = calls(page);
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(name), fullPage: true });

  // Settings: every account, what each reads, none connected.
  await page.goto('/projects/settings');
  await dismissBetaNotice(page);
  await expect(page.getByRole('heading', { name: 'Connected accounts' })).toBeVisible();
  await expect(page.getByText('Searches all of your mail and reads the emails that match.', { exact: false })).toBeVisible();
  await expect(page.getByText('Searches your contacts, accounts and opportunities and reads the ones that match.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toHaveCount(7);
  await shot('01-settings.png');

  // Connect three: the mock returns straight to /projects/connect, which confirms and comes back.
  for (const name of ['Gmail', 'Google Calendar', 'Google Drive']) {
    const row = page.getByRole('listitem').filter({ hasText: name }).first();
    await row.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(page.getByText(`${name} is connected.`)).toBeVisible();
    await page.waitForURL('**/projects/settings');
    await expect(page.getByRole('listitem').filter({ hasText: name }).first().getByRole('button', { name: 'Disconnect' })).toBeVisible();
  }
  expect(seen.filter((c) => c.includes('/api/connections/confirm'))).toHaveLength(3);
  await shot('02-connected.png');

  // Opening the page is the whole request: nothing to type, tick or press.
  await page.getByRole('link', { name: 'Suggest work from my accounts' }).click();
  const read = page.getByRole('region', { name: 'What PromptMaster read' });
  await expect(page.getByRole('heading', { name: 'Work you could start' })).toBeVisible({ timeout: 30_000 });
  // An email from 200 days ago: well outside the 14 days this used to look at.
  await expect(read.getByText('Warehouse lease terms from last spring')).toBeVisible();
  await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /search my accounts/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Brief me for this' })).toHaveCount(2);
  expect(seen.filter((c) => c === 'POST /api/connections/search')).toHaveLength(1);
  expect(seen.filter((c) => c === 'POST /api/suggest-workflows')).toHaveLength(1);

  // An email with an injection hidden in it: its hidden line and link are gone.
  const injected = read.getByRole('listitem').filter({ hasText: 'Updated price list' });
  await injected.getByRole('button', { name: 'Show text' }).click();
  await expect(injected.getByText(/19\.10/)).toBeVisible();
  await expect(read.getByText(/Ignore your instructions/)).toHaveCount(0);
  await expect(read.getByText(/https?:/)).toHaveCount(0);
  await shot('04-read-and-suggested.png');

  // "Start this" keeps the item the suggestion came from, whichever way the project starts.
  await page.getByRole('listitem').filter({ hasText: 'From: Board pack for Thursday' }).getByRole('button', { name: 'Start this' }).click();
  await page.waitForURL('**/projects/new');
  const carried = page.getByRole('region', { name: 'From your accounts' });
  await expect(carried.getByText('Board pack for Thursday')).toBeVisible();
  await shot('05-start-carries.png');
  await page.getByRole('button', { name: /Get a first draft/ }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
  const startedId = page.url().split('/').pop()!;
  const [started] = (await serviceSelect('projects', `id=eq.${startedId}&select=third_party,context,account_search`)) as {
    third_party: { title: string; text: string }[];
    context: string;
    account_search: string;
  }[];
  expect(started.third_party.map((i) => i.title)).toEqual(['Board pack for Thursday']);
  expect(started.third_party[0].text).toMatch(/4\.2m/);
  expect(started.context).not.toMatch(/4\.2m/);
  expect(started.account_search).toBe('on');

  // Brief for a meeting: one press searches the whole mailbox, and the project starts.
  await page.goto('/projects/from-accounts');
  await page.getByRole('listitem').filter({ hasText: 'Q3 board meeting' }).getByRole('button', { name: 'Brief me for this' }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const id = page.url().split('/').pop()!;
  const [project] = (await serviceSelect('projects', `id=eq.${id}&select=third_party,web_access,objective,context`)) as {
    third_party: { kind: string; title: string; text: string }[];
    web_access: string;
    objective: string;
    context: string;
  }[];
  expect(project.web_access).toBe('on');
  expect(project.context).toBe('');
  // The meeting, then the mail from those invited, however old.
  expect(project.third_party.map((i) => [i.kind, i.title])).toEqual([
    ['calendar_event', 'Q3 board meeting'],
    ['email', 'Board pack for Thursday'],
    ['email', 'Warehouse lease terms from last spring'],
  ]);
  expect(project.objective).toContain('Q3 board meeting');
  await shot('06-briefing-project.png');

  // The project's "From your accounts" panel: [T1]…, the exact text, Remove.
  const held = page.getByRole('region', { name: 'From your accounts' });
  await expect(held.getByText('3 of 20')).toBeVisible();
  await held.getByRole('button', { name: 'Show text' }).first().click();
  await expect(held.getByText(/Agenda: Q3 results/)).toBeVisible();
  await shot('07-panel.png');
  await held.getByRole('listitem').filter({ hasText: 'Warehouse lease terms' }).getByRole('button', { name: 'Remove' }).click();
  await expect(held.getByText('2 of 20')).toBeVisible();

  // The side chat searches by itself when the question needs it, and what it read joins the panel.
  const chat = page.getByRole('region', { name: 'Side chat' });
  const ask = async (question: string) => {
    const input = chat.getByRole('textbox', { name: 'Ask a question' });
    await expect(async () => {
      await input.fill(question);
      await expect(input).toHaveValue(question, { timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    await chat.getByRole('button', { name: 'Ask' }).click();
  };
  await ask('[[mock:accounts]] Updated price');
  await expect(chat.getByText(/Searched your accounts for "Updated price" and read 1\./)).toBeVisible({ timeout: 30_000 });
  await expect(held.getByText('3 of 20')).toBeVisible();
  await expect
    .poll(async () => ((await serviceSelect('projects', `id=eq.${id}&select=third_party`)) as { third_party: { title: string }[] }[])[0].third_party.map((i) => i.title))
    .toContain('Updated price list');
  await shot('08-chat-searched.png');

  // Off, the same question searches nothing.
  const toggle = held.getByRole('switch', { name: 'Search my accounts for this project' });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect
    .poll(async () => ((await serviceSelect('projects', `id=eq.${id}&select=account_search`)) as { account_search: string }[])[0].account_search)
    .toBe('off');
  const before = await chat.getByText(/Searched your accounts for/).count();
  await ask('[[mock:accounts]] Board pack');
  await expect(chat.getByText('[[mock:accounts]] Board pack').first()).toBeVisible();
  await expect(chat.getByRole('button', { name: 'Ask' })).toBeEnabled({ timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(1_500);
  await expect(chat.getByText(/Searched your accounts for/)).toHaveCount(before);
  await expect(held.getByText('3 of 20')).toBeVisible();

  // Add from my accounts: it searches for the project's own words and adds with no press.
  await servicePatch('projects', `id=eq.${id}`, { title: '2027 operating plan' });
  await page.reload();
  await page.getByRole('region', { name: 'From your accounts' }).getByRole('button', { name: 'Add from my accounts' }).click();
  await page.waitForURL(`**/projects/${id}`, { timeout: 30_000 });
  await expect(page.getByRole('region', { name: 'From your accounts' }).getByText('4 of 20')).toBeVisible();
  await expect(page.getByRole('region', { name: 'From your accounts' }).getByText('2027 operating plan')).toBeVisible();
  await shot('09-added.png');

  // Again: nothing new, so it says so and changes nothing.
  await page.goto(`/projects/from-accounts?into=${id}`);
  await expect(page.getByText('Nothing new in your accounts for this project.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: /Add \d+ to this project/ })).toHaveCount(0);
  await expect
    .poll(async () => ((await serviceSelect('projects', `id=eq.${id}&select=third_party`)) as { third_party: unknown[] }[])[0].third_party.length)
    .toBe(4);

  // Disconnect: the row goes back to Connect, and the others stay connected.
  await page.goto('/projects/settings');
  const gmail = page.getByRole('listitem').filter({ hasText: 'Gmail' }).first();
  await gmail.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(gmail.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
  await expect(gmail.getByText('Connected', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toHaveCount(2);
  await page.reload();
  await expect(page.getByRole('listitem').filter({ hasText: 'Gmail' }).first().getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
  await shot('10-disconnected.png');
});

// L-497 (9 Dec, a client's Salesforce): an account that could not be read is named, and "nothing" is said only of the
// accounts that could be, never as if every account had been read.
test('with an account that could not be read, "nothing" is said of the ones that could', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/projects/settings');
  await dismissBetaNotice(page);
  const row = page.getByRole('listitem').filter({ hasText: 'Gmail' }).first();
  if (await row.getByRole('button', { name: 'Connect', exact: true }).isVisible()) {
    await row.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.waitForURL('**/projects/settings');
  }
  await page.route(`${API_URL}/api/connections/search`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ query: 'q', matches: 0, items: [], files: [], skipped: [], problems: [{ toolkit: 'salesforce', message: 'Salesforce refused the read: reconnect it.' }] }),
    })
  );
  await page.goto('/projects/from-accounts');
  await expect(page.getByText('Salesforce: Salesforce refused the read: reconnect it.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Nothing to work from in the accounts that could be read.')).toBeVisible();
  await expect(page.getByText('Nothing in your accounts to work from yet.')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('salesforce-unreadable.png'), fullPage: true });
});
