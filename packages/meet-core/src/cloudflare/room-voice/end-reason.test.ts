import { MeetAiRefusalCode as Code } from '@tuturuuu/internal-api/meet-ai-refusal';
import { expect, it } from 'vitest';
import { MIRA_WORKSPACE_UNAVAILABLE } from '../../features/live-assistant/workspace-acceptance';
import { LiveBillingRefusal } from '../live/billing';
import { WORKSPACE_KEY_STOP } from '../live/workspace-key';
import {
  roomVoiceAbortReason,
  roomVoiceEndReason,
  roomVoiceErrorClass,
  roomVoiceLapse,
} from './end-reason';

it.each([
  [new LiveBillingRefusal(Code.OutOfCredits), 'budget'],
  [new LiveBillingRefusal(Code.RateLimited), 'budget'],
  [new LiveBillingRefusal(Code.ModelUnavailable), 'plan'],
  [new Error(MIRA_WORKSPACE_UNAVAILABLE), 'plan'],
  [new Error('Room voice payer changed'), 'payer'],
  [new Error(WORKSPACE_KEY_STOP), 'payer'],
  [new Error('live_billing_failed'), 'payer'],
  [new Error('Room voice provider unavailable'), 'provider'],
  [new Error('Room voice setup expired'), 'provider'],
  [new Error('Room audio adapter limit'), 'connect'],
  [new Error('Room audio publication missing'), 'connect'],
  [new Error('live_room_500'), 'connect'],
  [new Error('live_room_409'), 'connect'],
  [new Error('live_room_5000'), 'failed'],
  ['not an error', 'failed'],
] as const)('maps %s to %s', (error, reason) => {
  expect(roomVoiceEndReason(error)).toBe(reason);
});

it('maps aborts and lapses to the reason the room shows', () => {
  expect(roomVoiceAbortReason('provider_closed')).toBe('provider');
  expect(roomVoiceAbortReason('playback_socket_dropped')).toBe('connect');
  expect(roomVoiceAbortReason('activity_update_failed')).toBe('failed');
  expect(roomVoiceLapse(false, true, true)).toBe('plan');
  expect(roomVoiceLapse(true, true, true)).toBe('expired');
  expect(roomVoiceLapse(true, false, true)).toBe('idle');
  expect(roomVoiceLapse(true, false, false)).toBeUndefined();
});

it('reports only the error class, never the message', () => {
  const error = new Error('meeting 0b9c3d2e user someone@example.com');
  expect(roomVoiceErrorClass(error)).toBe('Error');
  expect(roomVoiceErrorClass(new LiveBillingRefusal(Code.OutOfCredits))).toBe(
    `LiveBillingRefusal:${Code.OutOfCredits}`
  );
  expect(roomVoiceErrorClass(new Error('live_room_403'))).toBe(
    'Error:live_room_403'
  );
  expect(roomVoiceErrorClass(new Error('live_room_403 for someone'))).toBe(
    'Error'
  );
});
