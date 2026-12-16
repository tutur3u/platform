// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { InternalApiError, type MeetShortLink } from '@tuturuuu/internal-api';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { buildJoinUrl } from '../lib/room-code';
import { CallMoreMenu } from './call-more-menu';
import { CallShareFrame } from './call-short-link-context';
import { CallShortLinkMenuItem } from './call-short-link-menu-item';
import { ControlMenuScope } from './control-button';
import { ShareMeetingButton } from './share-meeting';
import { JoinQrDialog } from './join-qr-dialog';

const api = vi.hoisted(() => ({ read: vi.fn(), create: vi.fn() }));
const clipboard = vi.hoisted(() => ({ writeText: vi.fn(), success: vi.fn() }));
vi.mock('@tuturuuu/internal-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/internal-api')>()),
  getWorkspaceMeetingCallShortLinks: api.read,
  createWorkspaceMeetingShortLink: api.create,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: clipboard.success, error: vi.fn() },
}));
vi.mock('./meet-mail-share', () => ({ MeetMailShare: () => null }));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value, size }: { value: string; size: number }) => (
    <svg data-testid={`join-qr-${size}`} data-value={value} />
  ),
}));

const meetingId = '00000000-0000-4000-8000-000000000001';
const generated: MeetShortLink = {
  id: 'generated',
  slug: 'meet/Example',
  url: 'https://ttr.gg/meet/Example',
  kind: 'generated',
  prefixed: true,
  expiresAt: '2099-01-01T00:00:00.000Z',
  clicks: 0,
  canEdit: false,
  canDelete: false,
};
const shortCopy = messages.meet.call.short_link;
const shareCopy = messages.meet.call.share;

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(navigator, { clipboard });
  api.create.mockResolvedValue({ link: generated });
});
afterEach(cleanup);

function renderCall({
  links = [],
  canReadWorkspace = true,
  canCreate = true,
  staff = false,
}: {
  links?: MeetShortLink[];
  canReadWorkspace?: boolean;
  canCreate?: boolean;
  staff?: boolean;
} = {}) {
  api.read.mockResolvedValue({ eligible: true, canCreate, staff, links });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <CallShareFrame
          wsId="workspace"
          meetingId={meetingId}
          accountId="account"
          canReadWorkspace={canReadWorkspace}
        >
          <ControlMenuScope onClose={() => undefined}>
            <CallShortLinkMenuItem />
          </ControlMenuScope>
          <ShareMeetingButton meetingId={meetingId} meetingName="Weekly sync" />
        </CallShareFrame>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}
const qrValue = (size: number) =>
  screen.getByTestId(`join-qr-${size}`).getAttribute('data-value');

it('lets a member copy a saved link from More and uses it in the QR', async () => {
  renderCall({ links: [generated], canCreate: false, staff: true });
  fireEvent.click(await screen.findByRole('button', { name: shortCopy.title }));
  await screen.findByRole('dialog', { name: shareCopy.title });
  await waitFor(() => expect(qrValue(112)).toBe(generated.url));
  expect(screen.queryByLabelText(shortCopy.custom)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: shortCopy.copy }));
  await waitFor(() => {
    expect(clipboard.writeText).toHaveBeenCalledWith(generated.url);
    expect(clipboard.success).toHaveBeenCalledWith(shortCopy.copied);
  });
  expect(api.create).not.toHaveBeenCalled();
});

it('uses a saved link in the Join QR dialog from More', async () => {
  api.read.mockResolvedValue({
    eligible: true,
    canCreate: false,
    staff: false,
    links: [generated],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <CallShareFrame
          wsId="workspace"
          meetingId={meetingId}
          accountId="account"
          canReadWorkspace
        >
          <JoinQrDialog
            open
            onOpenChange={vi.fn()}
            meetingId={meetingId}
            settings={{ shareNotes: false }}
          />
        </CallShareFrame>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  await waitFor(() => expect(qrValue(224)).toBe(generated.url));
  expect(screen.getByText('ttr.gg/meet/Example')).toBeTruthy();
});

it('hides creation when a workspace member has no link to copy', async () => {
  renderCall({ canCreate: false });
  fireEvent.click(screen.getByRole('button', { name: shareCopy.button }));
  await waitFor(() => {
    expect(screen.queryByRole('button', { name: shortCopy.title })).toBeNull();
  });
  expect(screen.queryByRole('button', { name: shortCopy.create })).toBeNull();
  expect(qrValue(112)).toBe(buildJoinUrl(window.location.origin, meetingId));
});

it('creates only after an explicit action and updates the QR', async () => {
  renderCall();
  fireEvent.click(screen.getByRole('button', { name: shareCopy.button }));
  const button = await screen.findByRole('button', { name: shortCopy.create });
  expect(qrValue(112)).toBe(buildJoinUrl(window.location.origin, meetingId));
  expect(api.create).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(qrValue(112)).toBe(generated.url));
  expect(api.create).toHaveBeenCalledExactlyOnceWith('workspace', meetingId, {
    kind: 'generated',
  });
});

it('keeps the standard join link and offers no create action to guests', () => {
  renderCall({ canReadWorkspace: false });
  expect(screen.queryByRole('button', { name: shortCopy.title })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: shareCopy.button }));
  expect(qrValue(112)).toBe(buildJoinUrl(window.location.origin, meetingId));
  expect(api.read).not.toHaveBeenCalled();
  expect(api.create).not.toHaveBeenCalled();
});

it('keeps a staff slug editable after validation and collision errors', async () => {
  renderCall({ links: [generated], staff: true });
  fireEvent.click(screen.getByRole('button', { name: shareCopy.button }));
  // Custom slugs stay folded until the staff member asks for one.
  expect(screen.queryByLabelText(shortCopy.custom)).toBeNull();
  fireEvent.click(
    await screen.findByRole('button', { name: shortCopy.custom })
  );
  const input = screen.getByLabelText(shortCopy.custom) as HTMLInputElement;
  const submit = screen.getByRole('button', { name: shortCopy.add_custom });

  fireEvent.change(input, { target: { value: 'admin' } });
  fireEvent.click(submit);
  expect(screen.getByRole('alert').textContent).toBe(
    shortCopy.errors.reserved_slug
  );
  expect(api.create).not.toHaveBeenCalled();

  api.create.mockRejectedValueOnce(new InternalApiError('Taken', 409, 'taken'));
  fireEvent.change(input, { target: { value: 'team-sync' } });
  fireEvent.click(submit);
  await screen.findByText(shortCopy.errors.taken);
  expect(input.value).toBe('team-sync');
  expect(qrValue(112)).toBe(generated.url);
});

it('lists the short link under Room guidance in More, opening a dialog', async () => {
  api.read.mockResolvedValue({ eligible: true, staff: false, links: [] });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <TooltipProvider>
          <CallShareFrame
            wsId="workspace"
            meetingId={meetingId}
            accountId="account"
            canReadWorkspace
          >
            <CallMoreMenu phone={{ chat: null, hand: null }} />
          </CallShareFrame>
        </TooltipProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.call.more_actions })
  );
  const group = await screen.findByRole('group', {
    name: messages.meet.call.more_groups.guidance,
  });
  const row = within(group).getByRole('button', { name: shortCopy.title });
  expect(row.getAttribute('aria-haspopup')).toBe('dialog');
});
