// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import {
  MeetingTierBadge,
  MeetingTierBadgeContainer,
} from './meeting-tier-badge';

const api = vi.hoisted(() => ({ tier: vi.fn() }));
vi.mock('@tuturuuu/internal-api', () => ({
  getMeetingWorkspaceTier: api.tier,
}));

afterEach(() => {
  cleanup();
  api.tier.mockReset();
});

function wrap(node: ReactNode) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <TooltipProvider delayDuration={0}>{node}</TooltipProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

async function openByFocus() {
  const badge = screen.getByRole('button', { name: /plan/ });
  await act(async () => {
    badge.focus();
  });
  return screen.findByRole('tooltip');
}

it('renders the tier inside a compact slot without fixed w-18 dead space', () => {
  render(wrap(<MeetingTierBadge tier="PRO" workspaceName="Acme" />));
  const slot = screen.getByTestId('meeting-tier-slot');
  expect(slot.className).not.toContain('w-18');
  expect(slot.className).toContain('empty:hidden');
  const badge = within(slot).getByText('PRO');
  expect(badge.className).toContain('text-dynamic-purple');
  expect(badge.className).toContain('rounded-full');
  expect(badge.querySelector('svg')).not.toBeNull();
});

it('renders FREE without the paid AI sparkle icon', () => {
  render(wrap(<MeetingTierBadge tier="FREE" workspaceName="Acme" />));
  const badge = screen.getByRole('button', {
    name: 'Acme workspace, FREE plan',
  });
  expect(badge.className).toContain('text-muted-foreground');
  expect(badge.querySelector('svg')).toBeNull();
});

it('opens the workspace, tier and AI features on keyboard focus', async () => {
  render(wrap(<MeetingTierBadge tier="PLUS" workspaceName="Acme" />));
  const badge = screen.getByRole('button', {
    name: 'Acme workspace, PLUS plan',
  });
  expect(badge.tabIndex).toBe(0);
  const tooltip = await openByFocus();
  expect(tooltip.textContent).toContain('Provided by workspace: Acme');
  expect(tooltip.textContent).toContain('PLUS plan');
  for (const feature of ['Live transcription', 'Mira', 'Live assessments']) {
    expect(tooltip.textContent).toContain(`${feature}Included`);
  }
});

it('opens the same details on hover', async () => {
  render(wrap(<MeetingTierBadge tier="ENTERPRISE" workspaceName="Acme" />));
  const badge = screen.getByRole('button', { name: /ENTERPRISE/ });
  await act(async () => {
    fireEvent.pointerMove(badge, { pointerType: 'mouse' });
  });
  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip.textContent).toContain('ENTERPRISE plan');
});

it('opens the details popover when clicked or tapped', () => {
  render(wrap(<MeetingTierBadge tier="PRO" workspaceName="Acme" />));
  const badge = screen.getByRole('button', {
    name: 'Acme workspace, PRO plan',
  });
  fireEvent.click(badge);
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain('Acme');
  expect(dialog.textContent).toContain('PRO plan');
  expect(dialog.textContent).toContain('MiraIncluded');
});

it('marks features the plan does not include', async () => {
  render(
    wrap(
      <MeetingTierBadge
        features={{ assessments: false }}
        tier="FREE"
        workspaceName="Acme"
      />
    )
  );
  const tooltip = await openByFocus();
  expect(tooltip.textContent).toContain('Live transcriptionNot included');
  expect(tooltip.textContent).toContain('Live assessmentsNot included');
});

it('collapses the slot while the tier is unknown', () => {
  render(wrap(<MeetingTierBadge tier={null} workspaceName="Acme" />));
  const slot = screen.getByTestId('meeting-tier-slot');
  expect(slot.childElementCount).toBe(0);
  expect(slot.className).not.toContain('w-18');
  expect(slot.className).toContain('empty:hidden');
  expect(screen.queryByRole('button')).toBeNull();
});

it('renders nothing while loading or after a failed read', async () => {
  api.tier.mockReturnValueOnce(new Promise(() => {}));
  render(wrap(<MeetingTierBadgeContainer meetingId="m-loading" />));
  expect(screen.getByTestId('meeting-tier-slot').childElementCount).toBe(0);
  cleanup();
  api.tier.mockRejectedValueOnce(new Error('denied'));
  render(wrap(<MeetingTierBadgeContainer meetingId="m-failed" />));
  await act(async () => {});
  expect(screen.getByTestId('meeting-tier-slot').childElementCount).toBe(0);
});

it('shows the plan, source workspace and features from the shared tier read', async () => {
  api.tier.mockResolvedValueOnce({
    tier: 'PRO',
    workspaceName: 'Tuturuuu',
    features: { liveTranscription: true, mira: true, liveAssessments: false },
  });
  render(wrap(<MeetingTierBadgeContainer meetingId="m-1" />));
  expect(await screen.findByText('PRO')).toBeTruthy();
  expect(api.tier).toHaveBeenCalledWith('m-1', expect.anything());
  const tooltip = await openByFocus();
  expect(tooltip.textContent).toContain('Provided by workspace: Tuturuuu');
  expect(tooltip.textContent).toContain('MiraIncluded');
  expect(tooltip.textContent).toContain('Live assessmentsNot included');
});

it('ships every tier string in Vietnamese', () => {
  expect(Object.keys(viMessages.meet.call.workspace_tier).sort()).toEqual(
    Object.keys(messages.meet.call.workspace_tier).sort()
  );
});
