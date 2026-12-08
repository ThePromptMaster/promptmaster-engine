/**
 * 14 Oct call: start like a normal chat, with an outline beside it, and move
 * to project-level work when ready.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { FrontDoor, itemsRead, sourcesFound, unfilledPlaceholders } from './front-door';

const frontDoor = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { frontDoor: (...a: unknown[]) => frontDoor(...a) } }));

const reply = (objective: string, requirements: string[] = []) => ({
  reply: 'Who is it for?',
  brief: { objective, audience: '', requirements, evidence: [], deliverables: [], stages: [], approvals: [] },
  ready: false,
});

beforeEach(() => frontDoor.mockReset());

describe('FrontDoor', () => {
  it('sends the opening message at once, as a chat would', async () => {
    frontDoor.mockResolvedValue(reply('Plan the offsite'));
    render(<FrontDoor opening="Plan the offsite" onReady={vi.fn()} onBack={vi.fn()} />);
    await screen.findByText('Who is it for?');
    expect(frontDoor).toHaveBeenCalledTimes(1);
    expect(frontDoor.mock.calls[0][0].turns).toEqual([{ role: 'user', content: 'Plan the offsite' }]);
  });

  it('sends what the user changed in the outline, and the attached material', async () => {
    frontDoor.mockResolvedValue(reply('Plan the offsite'));
    render(<FrontDoor opening="Plan the offsite" onReady={vi.fn()} onBack={vi.fn()} material="Venue list" />);
    await screen.findByText('Who is it for?');
    const add = screen.getByLabelText('Add a requirement');
    await userEvent.type(add, 'Under $5,000{Enter}');
    await userEvent.type(screen.getByLabelText('Your message'), 'For the leadership team');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(frontDoor).toHaveBeenCalledTimes(2));
    const sent = frontDoor.mock.calls[1][0];
    expect(sent.brief.requirements).toEqual(['Under $5,000']);
    expect(sent.edited).toEqual(['requirements']);
    expect(sent.material).toBe('Venue list');
  });

  it('makes the project in one press, counting outline edits as the user\'s own words', async () => {
    frontDoor.mockResolvedValue(reply('Plan the offsite'));
    const onReady = vi.fn();
    render(<FrontDoor opening="Plan the offsite" onReady={onReady} onBack={vi.fn()} />);
    await screen.findByText('Who is it for?');
    await userEvent.type(screen.getByLabelText('Add a requirement'), 'Under $5,000{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Make it a project' }));
    const [brief, , said, turns] = onReady.mock.calls[0];
    expect(brief.requirements).toEqual(['Under $5,000']);
    expect(said).toContain('Under $5,000');
    expect(turns.map((t: { role: string }) => t.role)).toEqual(['user', 'assistant']);
  });

  it('says Go starts on its own only when the person has it on (17 Nov hand pass)', async () => {
    frontDoor.mockResolvedValue(reply('Plan the offsite'));
    const { unmount } = render(<FrontDoor opening="Plan the offsite" onReady={vi.fn()} onBack={vi.fn()} />);
    await screen.findByText('Who is it for?');
    expect(screen.getByText(/Go starts on its own once the project is made/)).toBeInTheDocument();
    unmount();
    render(<FrontDoor opening="Plan the offsite" onReady={vi.fn()} onBack={vi.fn()} goStarts={false} />);
    await screen.findByText('Who is it for?');
    expect(screen.queryByText(/Go starts on its own/)).toBeNull();
  });

  it('searches the web (22 Oct), shows what it found, and numbers the next search after it', async () => {
    const source = (n: number) => ({ url: `https://example.org/${n}`, title: `Source ${n}`, excerpt: '' });
    frontDoor
      .mockResolvedValueOnce({ ...reply('A guide to Portugal'), reply: 'About 10.7 million [S1].', web_query: 'Portugal population', web_sources: [source(1)] })
      .mockResolvedValueOnce({ ...reply('A guide to Portugal'), reply: 'Lisbon [S2].', web_query: 'Portugal capital', web_sources: [source(2)] });
    const onReady = vi.fn();
    render(<FrontDoor opening="How many people live in Portugal?" onReady={onReady} onBack={vi.fn()} />);
    await screen.findByText(/Searched the web for “Portugal population”/);
    expect(screen.getByRole('link', { name: 'Source 1' })).toHaveAttribute('href', 'https://example.org/1');
    expect(frontDoor.mock.calls[0][0]).toMatchObject({ web_access: 'on', sources: [] });

    await userEvent.type(screen.getByLabelText('Your message'), 'And its capital?');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText(/Searched the web for “Portugal capital”/);
    expect(frontDoor.mock.calls[1][0].sources).toEqual([source(1)]);
    expect(screen.getByRole('link', { name: 'Source 2' }).closest('li')).toHaveTextContent('[S2] Source 2');

    await userEvent.click(screen.getByRole('button', { name: 'Make it a project' }));
    const turns = onReady.mock.calls[0][3];
    expect(sourcesFound(turns).map((s) => s.url)).toEqual(['https://example.org/1', 'https://example.org/2']);
  });
});

describe('the start conversation reads connected accounts (17 Nov, Sean: Drive and Salesforce)', () => {
  const item = { kind: 'file' as const, source: 'Google Drive', title: 'Q3 board pack', text: 'Revenue grew 12%.', when: '2 Nov' };
  it('asks for an account search, shows what was read, and sends it back with the next turn', async () => {
    frontDoor.mockResolvedValueOnce({ ...reply('A Q3 summary'), reply: 'Your board pack says revenue grew 12% [T1].', account_query: 'Q3 board pack', account_items: [item] });
    frontDoor.mockResolvedValueOnce(reply('A Q3 summary'));
    render(<FrontDoor opening="Summarise my Q3 board pack from Drive" onReady={vi.fn()} onBack={vi.fn()} />);
    await screen.findByText('Your board pack says revenue grew 12% [T1].');
    expect(frontDoor.mock.calls[0][0].account_search).toBe('on');
    expect(screen.getByText(/Read from your accounts: 1 item/)).toBeTruthy();
    expect(screen.getByText(/\[T1\] Google Drive · Q3 board pack/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Your message'), 'Keep it to one page');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(frontDoor).toHaveBeenCalledTimes(2));
    expect(frontDoor.mock.calls[1][0].account_items).toEqual([item]);
  });

  it('what was read is listed for the project', () => {
    expect(itemsRead([{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y', accounts: { query: 'q', items: [item] } }])).toEqual([item]);
  });
});

/** Sean, 8 Dec: "when in outline mode, a suggestion of what the next prompt could be that the user may want to use". */
describe('what the user might say next', () => {
  const NEXT = ['The offsite is on [date].', 'Draft the agenda for me now.'];

  it('is offered under the latest reply only, and a press puts it in the box without sending', async () => {
    const user = userEvent.setup();
    frontDoor
      .mockResolvedValueOnce({ ...reply('Plan the offsite'), next_prompts: ['Older suggestion.'] })
      .mockResolvedValueOnce({ ...reply('Plan the offsite'), reply: 'Noted.', next_prompts: NEXT });
    render(<FrontDoor opening="Plan the offsite" onReady={vi.fn()} onBack={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Older suggestion.' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Your message'), 'For the leadership team');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('Noted.');
    const group = screen.getByRole('group', { name: 'You could say next' });
    expect(screen.getAllByRole('group', { name: 'You could say next' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Older suggestion.' })).toBeNull();

    await user.click(within(group).getByRole('button', { name: 'Draft the agenda for me now.' }));
    expect(screen.getByLabelText('Your message')).toHaveValue('Draft the agenda for me now.');
    expect(frontDoor).toHaveBeenCalledTimes(2);
  });

  it('selects a placeholder to type over, and will not send it unfilled', async () => {
    const user = userEvent.setup();
    frontDoor.mockResolvedValue({ ...reply('Plan the offsite'), next_prompts: NEXT });
    render(<FrontDoor opening="Plan the offsite" onReady={vi.fn()} onBack={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'The offsite is on [date].' }));
    const box = screen.getByLabelText<HTMLTextAreaElement>('Your message');
    expect(box).toHaveValue('The offsite is on [date].');
    await waitFor(() => expect([box.selectionStart, box.selectionEnd]).toEqual([18, 24]));

    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Replace [date] with your own words, or delete it, before sending.');
    expect(frontDoor).toHaveBeenCalledTimes(1);
    await waitFor(() => expect([box.selectionStart, box.selectionEnd]).toEqual([18, 24]));

    // Typed over (the test's typist loses a selection set by code, so the line is retyped), it sends as the user's own words.
    await user.clear(box);
    await user.type(box, 'The offsite is on 12 March.');
    expect(box).toHaveValue('The offsite is on 12 March.');
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(frontDoor).toHaveBeenCalledTimes(2));
    expect(frontDoor.mock.calls[1][0].turns.at(-1)).toEqual({ role: 'user', content: 'The offsite is on 12 March.' });
  });

  it('is not shown while the next reply is on its way', async () => {
    let finish: (v: unknown) => void = () => {};
    frontDoor
      .mockResolvedValueOnce({ ...reply('Plan the offsite'), next_prompts: NEXT })
      .mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    const user = userEvent.setup();
    render(<FrontDoor opening="Plan the offsite" onReady={vi.fn()} onBack={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Draft the agenda for me now.' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.queryByRole('group', { name: 'You could say next' })).toBeNull();
    finish({ ...reply('Plan the offsite'), reply: 'Here it is.' });
    await screen.findByText('Here it is.');
    expect(screen.queryByRole('group', { name: 'You could say next' })).toBeNull();
  });

  it('only a placeholder from the chosen suggestion holds the message', () => {
    expect(unfilledPlaceholders('The offsite is on [date] in [city].', 'The offsite is on [date] in Lisbon.')).toEqual(['[date]']);
    expect(unfilledPlaceholders(null, 'See [1] for details')).toEqual([]);
    expect(unfilledPlaceholders('Draft it now.', 'Draft it now [please]')).toEqual([]);
    // A bracketed choice, as one came back on prod (8 Dec), is held too.
    const choice = 'El 15 de mayo cae en sábado; [mantenemos las fechas / las cambiamos a ...].';
    expect(unfilledPlaceholders(choice, choice)).toEqual(['[mantenemos las fechas / las cambiamos a ...]']);
  });
});
