import { describe, expect, it } from 'vitest';
import { InternalApiError, parseInternalApiError } from './internal-api-error';
import { readMeetAiRefusal } from './meet-ai-refusal';

const billingPath = '/d290f1ee-6c54-4b01-90e6-d701748f0851/billing';

describe('Meet AI refusal transport', () => {
  it('carries the host billing path as a typed refusal', async () => {
    const refusal = {
      code: 'out_of_credits',
      viewerCanManageCredits: true,
      billingPath,
    };
    const error = await parseInternalApiError(
      Response.json(
        { error: 'Credits exhausted', code: refusal.code, refusal },
        { status: 402 }
      )
    );
    expect(error).toBeInstanceOf(InternalApiError);
    expect(error.meetAiRefusal).toEqual(refusal);
  });

  it.each([
    'room_budget_reached',
    'mira_attendee_absent',
    'mira_attendee_muted',
    'mira_attendee_stopped',
    'mira_attendee_ended',
    'mira_attendee_request_required',
  ])('preserves the attendee refusal %s', async (code) => {
    const error = await parseInternalApiError(
      Response.json({ code, refusal: { code } }, { status: 409 })
    );
    expect(error.meetAiRefusal).toEqual({ code });
  });

  it('carries the exact attendee limit and the room authority to raise it', async () => {
    const refusal = {
      code: 'mira_attendee_limit_reached',
      limit: 'per_person',
      canRaise: false,
    };
    const error = await parseInternalApiError(
      Response.json({ code: refusal.code, refusal }, { status: 429 })
    );
    expect(error.meetAiRefusal).toEqual(refusal);
  });

  it('removes an untrusted destination and suppresses mismatched error metadata', async () => {
    const refusal = {
      code: 'out_of_credits',
      viewerCanManageCredits: true,
      billingPath: '//foreign.example/redirect',
    };
    const response = (code: string) =>
      Response.json(
        { error: 'Credits exhausted', code, refusal },
        { status: 402 }
      );
    expect(
      (await parseInternalApiError(response(refusal.code))).meetAiRefusal
    ).toEqual({ code: refusal.code, viewerCanManageCredits: false });
    expect(
      (await parseInternalApiError(response('operator_disabled'))).meetAiRefusal
    ).toBeUndefined();
  });
});

it.each(['daily_credit_limit', 'model_not_on_plan'] as const)(
  'keeps vetted billing and owner links for %s',
  (code) => {
    const enablePath = '/r/room?settingsTab=mira';
    expect(
      readMeetAiRefusal({
        code,
        viewerCanManageCredits: true,
        billingPath,
        viewerIsOwner: true,
        enablePath,
      })
    ).toEqual({
      code,
      viewerCanManageCredits: true,
      billingPath,
      viewerIsOwner: true,
      enablePath,
    });
    expect(
      readMeetAiRefusal({
        code,
        viewerCanManageCredits: false,
        billingPath,
        viewerIsOwner: false,
        enablePath,
      })
    ).toEqual({ code, viewerCanManageCredits: false, viewerIsOwner: false });
  }
);

it('discards workspace key actions from a platform setup refusal', () => {
  expect(
    readMeetAiRefusal({
      code: 'provider_not_configured',
      viewerIsOwner: true,
      enablePath:
        'https://tuturuuu.com/d290f1ee-6c54-4b01-90e6-d701748f0851?settingsDialog=open&settingsTab=ai_provider_keys',
      fix: 'add_workspace_key',
    })
  ).toEqual({ code: 'provider_not_configured' });
  expect(readMeetAiRefusal({ code: 'provider_key_invalid' })).toBeUndefined();
});
