/**
 * L-484 (the client's 6 Dec emails 11 and 12, Willow Room): the share dialog states only the approvals on record,
 * keeps them apart from sending, makes one link to this exact version, and records how the message went. A send
 * from the connected Gmail takes one confirmed press; a guest is never offered it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const auth = vi.hoisted(() => ({ user: { id: 'u', is_anonymous: false } as { id: string; is_anonymous: boolean } | null }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: auth.user, loading: false }) }));
const api = vi.hoisted(() => ({
  outreachMailbox: vi.fn(async () => ({ mailboxes: [{ toolkit: 'gmail', address: 'me@example.com' }] })),
  shareDraft: vi.fn(async (req: { link: string }) => ({ subject: 'Willow Room opens at 11:45 a.m.', body: `Hi Maya,\n\nThe Willow Room opens at 11:45 a.m. on Saturday.\n\n${req.link}` })),
  shareSend: vi.fn(async () => ({ message_id: 'm-1', thread_url: 'https://mail.google.com/mail/u/0/#all/t-1', sent_as: 'me@example.com' })),
}));
vi.mock('@/lib/api/client', () => ({ api }));

import { ShareDialog } from './share-dialog';

const draft = { id: 'draft_notice', label: 'Draft notice', exit_criteria: [{ id: 'draft_notice.ok', label: 'I approve the current draft of the notice', check: 'manual' as const }] };
const human = { id: 'human_approval', exit_criteria: [{ id: 'human_approval.ok', label: 'I approve Draft notice v3 for the final handoff', check: 'manual' as const }] };
const LINK = 'https://www.promptmasterv1.com/review/tok';

function open(over: Partial<Parameters<typeof ShareDialog>[0]> = {}) {
  const onCreateLink = vi.fn(async () => LINK);
  const onRecord = vi.fn(async () => {});
  render(
    <ShareDialog
      project={{ title: 'Willow Room opening notice', objective: 'Prepare an internal Willow Room opening notice.', audience: '', constraints: '', model: '', manual_checks: { 'human_approval.ok': true }, manual_check_versions: { 'human_approval.ok': 'ha3' } } as never}
      stage={draft as never}
      stages={[draft, human] as never}
      version={{ id: 'dn3', version_number: 3, content: 'The Willow Room opens at 11:45 a.m. on Saturday.' }}
      versions={[{ id: 'dn3', version_number: 3, change_summary: '', content: 'The Willow Room opens at 11:45 a.m. on Saturday.' }]}
      records={[]}
      events={[{ type: 'approval_given', stage_id: 'human_approval', payload: { criterion_id: 'human_approval.ok', version_id: 'ha3', covers: [{ stage_id: 'draft_notice', version_id: 'dn3', version_number: 3 }], check_id: 'c' } }] as never}
      stageLabel={(id) => (id === 'human_approval' ? 'Human approval' : 'Draft notice')}
      versionNumber={() => 3}
      onCreateLink={onCreateLink}
      onRecord={onRecord}
      onClose={() => {}}
      {...over}
    />
  );
  return { onCreateLink, onRecord };
}

beforeEach(() => {
  auth.user = { id: 'u', is_anonymous: false };
  vi.clearAllMocks();
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
});

describe('Share or hand off', () => {
  it('states the approval on record through Human approval v3, apart from sending, and warns that the project is internal', () => {
    open();
    expect(screen.getByText(/Approved through Human approval v3: Draft notice v3/)).toBeInTheDocument();
    expect(screen.getByText(/Sending it is a separate decision, and it is yours/)).toBeInTheDocument();
    expect(screen.getByText(/This project says it is internal/)).toBeInTheDocument();
  });

  it('writes the message from the record with one link to this exact version, which can be taken out', async () => {
    const { onCreateLink } = open();
    fireEvent.change(document.querySelector('[data-share-email]')!, { target: { value: 'maya@example.com' } });
    fireEvent.click(document.querySelector('[data-share-invited]')!);
    fireEvent.click(document.querySelector('[data-share-write]')!);
    await screen.findByText(/opens Draft notice v3 exactly, even after later versions/);
    expect(onCreateLink).toHaveBeenCalledWith({ name: '', email: 'maya@example.com', openTo: 'invited' });
    const req = (api.shareDraft.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(req).toMatchObject({ purpose: 'deliver', version_label: 'Draft notice v3', link: LINK });
    expect(req.approvals).toEqual([{ record: 'Draft notice v3 (through Human approval v3)', approval: 'I approve Draft notice v3 for the final handoff', by: 'you' }]);
    fireEvent.click(document.querySelector('[data-share-take-out]')!);
    expect((document.querySelector('[data-share-body]') as HTMLTextAreaElement).value).not.toContain(LINK);
  });

  it('Copy records the message as drafted, with the link it carries', async () => {
    const { onRecord } = open();
    fireEvent.change(document.querySelector('[data-share-email]')!, { target: { value: 'maya@example.com' } });
    fireEvent.click(document.querySelector('[data-share-write]')!);
    await screen.findByText('Copy the message');
    fireEvent.click(document.querySelector('[data-share-copy]')!);
    await waitFor(() => expect(onRecord).toHaveBeenCalledWith({ to: 'maya@example.com', status: 'drafted', how: 'copied', link: LINK }));
    expect(api.shareSend).not.toHaveBeenCalled();
    // A copy sends nothing: the person can still send it, and a second press records nothing new (8 Dec, production pass).
    expect(await screen.findByText(/Recorded as drafted for maya@example.com/)).toBeInTheDocument();
    expect(screen.getByText('Send now from me@example.com')).toBeInTheDocument();
    fireEvent.click(document.querySelector('[data-share-copy]')!);
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(2));
    expect(onRecord).toHaveBeenCalledTimes(1);
  });

  it('sends from the connected Gmail only after the confirming press, and records it as sent', async () => {
    const { onRecord } = open();
    fireEvent.change(document.querySelector('[data-share-email]')!, { target: { value: 'maya@example.com' } });
    fireEvent.click(document.querySelector('[data-share-write]')!);
    fireEvent.click(await screen.findByText('Send now from me@example.com'));
    expect(api.shareSend).not.toHaveBeenCalled();
    expect(screen.getByText('Send this to maya@example.com now, from me@example.com?')).toBeInTheDocument();
    fireEvent.click(document.querySelector('[data-share-send-confirm]')!);
    await waitFor(() => expect(api.shareSend).toHaveBeenCalledWith(expect.objectContaining({ to: 'maya@example.com', confirmed: true })));
    await waitFor(() => expect(onRecord).toHaveBeenCalledWith({ to: 'maya@example.com', status: 'sent', how: 'Gmail (me@example.com)', messageId: 'm-1', link: LINK }));
    expect(await screen.findByText(/Sent to maya@example.com from me@example.com/)).toBeInTheDocument();
  });

  it('a guest copies or opens it in email; no send is offered and no mailbox is read', async () => {
    auth.user = { id: 'g', is_anonymous: true };
    open();
    fireEvent.click(document.querySelector('[data-share-write]')!);
    await screen.findByText('Copy the message');
    expect(screen.queryByText(/Send now from/)).toBeNull();
    expect(api.outreachMailbox).not.toHaveBeenCalled();
  });

  it('nothing recorded as sent before: a correction cannot be chosen', () => {
    open();
    expect((document.querySelector('[data-share-purpose="correct"]') as HTMLInputElement).disabled).toBe(true);
  });
});

// L-501 (the client, 8 Dec: "make it so you can record multiple people … for other functions similar"): the next
// person gets a message, a link and a record of their own, and every send is confirmed on its own.
describe('sharing with several people', () => {
  it('after one is sent, "Share with another person" starts the next with a new link and its own record', async () => {
    const { onRecord, onCreateLink } = open();
    fireEvent.change(document.querySelector('[data-share-email]')!, { target: { value: 'maya@example.com' } });
    fireEvent.click(document.querySelector('[data-share-write]')!);
    fireEvent.click(await screen.findByText('Send now from me@example.com'));
    fireEvent.click(document.querySelector('[data-share-send-confirm]')!);
    await screen.findByText(/Sent to maya@example.com/);
    fireEvent.click(document.querySelector('[data-share-another]')!);
    expect((document.querySelector('[data-share-email]') as HTMLInputElement).value).toBe('');
    fireEvent.change(document.querySelector('[data-share-email]')!, { target: { value: 'lee@example.com' } });
    fireEvent.click(document.querySelector('[data-share-write]')!);
    await screen.findByText('Copy the message');
    fireEvent.click(document.querySelector('[data-share-copy]')!);
    await waitFor(() => expect(onRecord).toHaveBeenCalledTimes(2));
    expect(onRecord.mock.calls.map((c) => (c as unknown as [{ to: string; status: string }])[0])).toEqual([
      expect.objectContaining({ to: 'maya@example.com', status: 'sent' }),
      expect.objectContaining({ to: 'lee@example.com', status: 'drafted' }),
    ]);
    expect(onCreateLink).toHaveBeenCalledTimes(2);
    expect(api.shareSend).toHaveBeenCalledTimes(1);
  });

  it('two addresses in one message are refused with how to send to each', async () => {
    open();
    fireEvent.change(document.querySelector('[data-share-email]')!, { target: { value: 'maya@example.com' } });
    fireEvent.click(document.querySelector('[data-share-write]')!);
    await screen.findByText('Copy the message');
    fireEvent.change(document.querySelector('[data-share-to]')!, { target: { value: 'maya@example.com, lee@example.com' } });
    fireEvent.click(await screen.findByText('Send now from me@example.com'));
    expect(await screen.findByText(/One address per message/)).toBeInTheDocument();
    expect(api.shareSend).not.toHaveBeenCalled();
  });
});
