// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../apps/meet/messages/en.json';
import vi_ from '../../../../../apps/meet/messages/vi.json';
import {
  clearMiraEnableRequest,
  registerMiraEnableHost,
} from '../live-assistant/mira-enable-request';
import { MeetAiRefusalState } from './meet-ai-refusal-state';
import { MEET_AI_REFUSAL_CODES, type MeetAiRefusal } from './refusal-types';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
vi.mock('../live-assistant/mira-workspace-off', () => ({
  MiraWorkspaceOff: () => <p>workspace-terms-state</p>,
}));

const copy = en.meet.ai_refusal;
afterEach(() => {
  cleanup();
  clearMiraEnableRequest();
  vi.clearAllMocks();
  vi.useRealTimers();
});

function show(
  refusal: MeetAiRefusal,
  props: Partial<Parameters<typeof MeetAiRefusalState>[0]> = {},
  messages: typeof en = en
) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetAiRefusalState refusal={refusal} meetingId="room" {...props} />
    </NextIntlClientProvider>
  );
}

const alertText = () => screen.getByRole('alert').textContent ?? '';

it('has copy for every code in both bundles and never the generic failure', () => {
  for (const code of MEET_AI_REFUSAL_CODES) {
    for (const messages of [en, vi_]) {
      show({ code, viewerIsOwner: false }, {}, messages);
      expect(alertText()).not.toMatch(/could not answer|chưa thể trả lời/u);
      expect(alertText().length).toBeGreaterThan(5);
      cleanup();
    }
  }
});

it('out_of_credits: a host billing manager gets Top up linking to billing', () => {
  show({
    code: 'out_of_credits',
    viewerCanManageCredits: true,
    billingPath: '/ws/billing',
  });
  expect(alertText()).toContain(copy.out_of_credits_manager);
  const link = screen.getByRole('link', { name: copy.top_up });
  expect(link.getAttribute('href')).toBe('/ws/billing');
});

it('out_of_credits: everyone else gets a neutral line and no billing link', () => {
  show({ code: 'out_of_credits', viewerCanManageCredits: false });
  expect(alertText()).toBe(copy.out_of_credits_member);
  expect(screen.queryByRole('link')).toBeNull();
  cleanup();
  // A billing path without the manager flag is never shown.
  show({ code: 'out_of_credits', billingPath: '/ws/billing' });
  expect(screen.queryByRole('link')).toBeNull();
});

it('owner_must_enable: the owner accepts the current terms in the one Mira dialog', () => {
  const unregister = registerMiraEnableHost();
  show({ code: 'owner_must_enable', viewerIsOwner: true });
  expect(alertText()).toContain(copy.owner_must_enable_owner);
  expect(copy.owner_must_enable_owner).toMatch(/current Mira terms/);
  fireEvent.click(screen.getByRole('button', { name: copy.accept_terms }));
  unregister();
});

it('owner_must_enable: without a dialog the owner follows enablePath', () => {
  show({
    code: 'owner_must_enable',
    viewerIsOwner: true,
    enablePath: '/ws/settings/mira',
  });
  expect(
    screen.getByRole('link', { name: copy.accept_terms }).getAttribute('href')
  ).toBe('/ws/settings/mira');
});

it.each(['owner_must_enable', 'terms_required'] as const)(
  '%s: a member is told the owner must accept the current terms, with no action',
  (code) => {
    show({ code, viewerIsOwner: false });
    const text =
      code === 'owner_must_enable'
        ? copy.owner_must_enable_member
        : copy.terms_required_member;
    expect(alertText()).toBe(text);
    expect(text).toMatch(/current Mira terms/);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  }
);

it('names the current terms for members in Vietnamese too', () => {
  for (const key of [
    'owner_must_enable_owner',
    'owner_must_enable_member',
    'terms_required_member',
  ] as const)
    expect(vi_.meet.ai_refusal[key]).toMatch(/hiện tại/);
});

it('terms_required: an owner, admin or staff accepts; others request a fix in the call', () => {
  const unregister = registerMiraEnableHost();
  show({ code: 'terms_required', viewerIsOwner: true });
  expect(screen.getByRole('button', { name: copy.accept_terms })).toBeTruthy();
  cleanup();
  show({ code: 'terms_required', viewerIsOwner: false });
  expect(screen.getByText(copy.terms_required_member)).toBeTruthy();
  const request = screen.getByRole('button', { name: copy.request_fix });
  expect(request.getAttribute('data-testid')).toBe('meet-mira-quick-fix');
  unregister();
  cleanup();
  // Outside a call there is no room chat to ask in.
  show({ code: 'terms_required', viewerIsOwner: false });
  expect(screen.queryByRole('button')).toBeNull();
});

it('terms and enable refusals without an owner flag resolve the owner from workspace terms', () => {
  show({ code: 'terms_required' }, { wsId: 'ws' });
  expect(alertText()).toBe('workspace-terms-state');
});

it.each([
  [
    'mira_attendee_request_required',
    'onRequestAttendee',
    copy.request_attendee,
  ],
  ['consent_required', 'onConsent', copy.turn_on],
  ['account_confirmation_required', 'onConfirmAccount', copy.confirm_account],
  ['ai_data_consent_required', 'onDataConsent', copy.review_data_consent],
] as const)('%s routes to the existing flow', (code, handler, label) => {
  const flow = vi.fn();
  show({ code }, { [handler]: flow });
  expect(alertText()).toContain(copy[code]);
  fireEvent.click(screen.getByRole('button', { name: label }));
  expect(flow).toHaveBeenCalledOnce();
  cleanup();
  show({ code });
  expect(screen.queryByRole('button')).toBeNull();
});

it.each([
  'operator_disabled',
  'content_filtered',
  'output_limit',
  'meeting_unavailable',
  'account_ineligible',
  'room_budget_reached',
  'mira_attendee_absent',
  'mira_attendee_muted',
  'mira_attendee_stopped',
  'mira_attendee_ended',
  'mira_attendee_limit_reached',
] as const)('%s explains itself without an action', (code) => {
  show({ code }, { onRetry: vi.fn() });
  expect(alertText()).toBe(copy[code]);
  expect(screen.queryByRole('button')).toBeNull();
});

it.each([
  ['temporary_error_retry', true],
  ['model_unavailable', false],
] as const)(
  '%s retries and passes the fresh request id flag',
  (code, fresh) => {
    const onRetry = vi.fn();
    show({ code, retryWithNewRequestId: fresh }, { onRetry });
    expect(alertText()).toContain(copy[code]);
    fireEvent.click(screen.getByRole('button', { name: copy.retry }));
    expect(onRetry).toHaveBeenCalledWith({ freshRequestId: fresh });
  }
);

it('rate_limited waits out a short cooldown before Retry unlocks', () => {
  vi.useFakeTimers();
  const onRetry = vi.fn();
  show({ code: 'rate_limited' }, { onRetry, cooldownSeconds: 2 });
  const button = screen.getByRole('button', { name: 'Retry in 2s' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  act(() => vi.advanceTimersByTime(2000));
  const ready = screen.getByRole('button', { name: copy.retry });
  expect((ready as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(ready);
  expect(onRetry).toHaveBeenCalledWith({ freshRequestId: false });
});

it('shows an action-less provider refusal even to the owner', () => {
  show({
    code: 'provider_not_configured',
    viewerIsOwner: true,
    enablePath: '/r/room?settingsTab=mira',
  });
  expect(alertText()).toBe(copy.provider_not_configured);
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('daily_credit_limit: a host billing manager can top up or wait for the reset', () => {
  show({
    code: 'daily_credit_limit',
    viewerCanManageCredits: true,
    billingPath: '/ws/billing',
  });
  expect(alertText()).toContain(copy.daily_credit_limit_manager);
  expect(
    screen.getByRole('link', { name: copy.top_up }).getAttribute('href')
  ).toBe('/ws/billing');
  cleanup();
  show({ code: 'daily_credit_limit' });
  expect(alertText()).toBe(copy.daily_credit_limit_member);
  expect(screen.queryByRole('link')).toBeNull();
});

it('model_not_on_plan: the owner picks another model, others get neutral text', () => {
  const onPickModel = vi.fn();
  show({ code: 'model_not_on_plan', viewerIsOwner: true }, { onPickModel });
  expect(alertText()).toContain(copy.model_not_on_plan_owner);
  fireEvent.click(screen.getByRole('button', { name: copy.pick_model }));
  expect(onPickModel).toHaveBeenCalledOnce();
  cleanup();
  show({ code: 'model_not_on_plan', viewerIsOwner: false }, { onPickModel });
  expect(alertText()).toBe(copy.model_not_on_plan_member);
  expect(screen.queryByRole('button')).toBeNull();
});

it('credit_source_revoked: the host switches source, others ask the host', () => {
  const onSwitchSource = vi.fn();
  show({ code: 'credit_source_revoked' }, { onSwitchSource });
  expect(alertText()).toContain(copy.credit_source_revoked_host);
  fireEvent.click(screen.getByRole('button', { name: copy.switch_source }));
  expect(onSwitchSource).toHaveBeenCalledOnce();
  cleanup();
  show({ code: 'credit_source_revoked' });
  expect(alertText()).toBe(copy.credit_source_revoked);
  expect(screen.queryByRole('button')).toBeNull();
});
