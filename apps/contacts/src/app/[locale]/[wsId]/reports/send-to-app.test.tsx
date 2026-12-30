import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../messages/en.json';
import type { AppTarget } from './parent-app-api';
import { AppStatus, SendToApp, SendToAppDialog } from './send-to-app';
import { type AppReport, useParentApp } from './use-parent-app';

const api = vi.hoisted(() => ({ read: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/education-extras', () => ({ CONTACTS_EDUCATION_EXTRAS: true }));
vi.mock('./parent-app-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./parent-app-api')>()),
  readAppTargets: api.read,
  sendToApp: api.send,
}));

const digest = 'a'.repeat(64);
const row = (id: string, name: string): AppReport => ({
  kind: 'report',
  id,
  contactId: `contact-${id}`,
  name,
  title: 'December',
  version: 'APPROVED/ready',
});
const target = (
  { contactId, id, kind }: AppReport,
  over: Partial<AppTarget> = {}
): AppTarget => ({
  kind,
  id,
  contactId,
  childName: null,
  digest,
  reason: null,
  families: [
    { verificationId: `family-${id}`, parentName: null, state: 'new' },
  ],
  ...over,
});
const [sam, mia, kim, lee] = [
  row('sam', 'Sam'),
  row('mia', 'Mia'),
  row('kim', 'Kim'),
  row('lee', 'Lee'),
];
let targets: Record<string, AppTarget>;
const sent = vi.fn();

function Page({
  canSend = true,
  rows,
}: {
  canSend?: boolean;
  rows: AppReport[];
}) {
  const app = useParentApp('ws', rows, canSend);
  return (
    <>
      {rows.map((report) => (
        <AppStatus key={report.id} target={app.targetOf(report)} />
      ))}
      <SendToApp app={app} chosen={rows} />
      <SendToAppDialog app={app} onSent={sent} />
    </>
  );
}
const show = (rows: AppReport[], canSend = true) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <Page canSend={canSend} rows={rows} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  sent.mockReset();
  targets = {
    sam: target(sam),
    mia: target(mia, { digest: null, reason: 'pending', families: [] }),
    kim: target(kim, {
      families: [
        { verificationId: 'family-kim', parentName: null, state: 'seen' },
      ],
    }),
    lee: target(lee, { digest: null, reason: 'no_parent', families: [] }),
  };
  api.read
    .mockReset()
    .mockImplementation(async (_ws: string, items: AppReport[]) =>
      items.flatMap(({ id }) => targets[id] ?? [])
    );
  api.send.mockReset().mockImplementation(async (_ws, items: AppReport[]) =>
    items.map(({ contactId, id, kind }) => ({
      kind,
      id,
      contactId,
      sent: 1,
      error: null,
    }))
  );
});
afterEach(cleanup);

describe('sending reports to the parent app', () => {
  it('sends the approved report and says why each other one stays', async () => {
    show([sam, mia, kim, lee]);
    await screen.findByText('Seen');
    expect(screen.getByText('Not approved')).toBeTruthy();
    press('Send to parent app (4)');
    const dialog = await screen.findByRole('dialog', {
      name: 'Send 1 report to 1 parent?',
    });
    const inside = within(dialog);
    expect(
      inside.getByText(
        'This does not send an email. Monthly reports include the class posts and attendance you can see, but no marks.'
      )
    ).toBeTruthy();
    for (const reason of [
      'Not approved yet. Approve them first.',
      'Parents already have these.',
      'No parent is linked to this student in the app.',
    ]) {
      expect(inside.getByText(reason)).toBeTruthy();
    }
    expect(api.send).not.toHaveBeenCalled();
    press('Send 1 report');
    await waitFor(() => expect(sent).toHaveBeenCalledOnce());
    expect(api.send.mock.calls[0]?.[1]).toMatchObject([{ id: 'sam', digest }]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('offers no send when nothing can go', async () => {
    show([mia]);
    await screen.findByText('Not approved');
    press('Send to parent app (1)');
    await screen.findByRole('dialog', {
      name: 'None of these can be sent now',
    });
    expect(screen.queryByRole('button', { name: /^Send \d/u })).toBeNull();
  });

  it('names a row of a class they do not teach, and an old one parents have', async () => {
    delete targets.mia;
    targets.kim = target(kim, {
      reason: 'too_old',
      families: [
        { verificationId: 'family-kim', parentName: null, state: 'sent' },
      ],
    });
    show([sam, mia, kim]);
    await screen.findByText('Sent');
    press('Send to parent app (3)');
    await screen.findByText('Not sent: 2 reports');
    expect(
      screen.getByText('You do not have access to this class.')
    ).toBeTruthy();
    expect(screen.getByText('Mia · December')).toBeTruthy();
    expect(screen.getByText('Parents already have these.')).toBeTruthy();
  });

  it('keeps a refused report on screen with its reason', async () => {
    api.send.mockResolvedValue([
      {
        kind: 'report',
        id: 'sam',
        contactId: 'contact-sam',
        sent: 0,
        error: 'preview_stale',
      },
    ]);
    show([sam]);
    await screen.findByText('Not sent');
    press('Send to parent app (1)');
    await screen.findByText('Will be sent: 1 report');
    press('Send 1 report');
    await screen.findByText(
      'The report changed while you were sending. Check it and send again.'
    );
    expect(
      screen.getByRole('dialog', { name: 'Nothing was sent' })
    ).toBeTruthy();
  });

  it('stays hidden where there is no parent app or no permission', async () => {
    api.read.mockRejectedValue(new InternalApiError('off', 403));
    show([sam]);
    await waitFor(() => expect(api.read).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
    cleanup();
    api.read.mockClear();
    show([sam], false);
    expect(api.read).not.toHaveBeenCalled();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
