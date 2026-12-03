import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TRUSTED_BYPASS_RULES } from './api-proxy-bypass-rules';
import {
  isTrustedMeetChatUploadCleanupRequest,
  isTrustedMeetSelfOutboxRequest,
  isTrustedRealtimeServiceRequest,
  MEET_CHAT_UPLOAD_CLEANUP_PATH,
  MEET_SELF_OUTBOX_PATH,
  REALTIME_SERVICE_TICKET_ROUTES,
  verifyMeetSelfOutboxTicket,
  verifyRealtimeServiceTicket,
} from './realtime-service-ticket';

const secret = 'disposable-test-secret';
const DOCUMENT = '/api/v1/realtime/documents/checkpoint';
const PROGRAMMING = '/api/v1/realtime/programming/checkpoint';
const WHITEBOARD = '/api/v1/realtime/whiteboard/checkpoint';
const SOURCE = '/api/v1/internal/playground-execution/source';
const EXPORT = '/api/v1/internal/playground-execution/export';
const future = Math.floor(Date.now() / 1000) + 30;
function sign(payload: Record<string, unknown>, key = secret) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encoded}.${createHmac('sha256', key).update(encoded).digest('base64url')}`;
}
const documentTicket = sign({
  aud: 'tuturuuu.channels',
  kind: 'document-checkpoint',
  exp: future,
});
const programmingTicket = sign({
  aud: 'tuturuuu.collaboration',
  kind: 'checkpoint',
  exp: future,
});
const whiteboardTicket = sign({
  aud: 'tuturuuu.meet.whiteboard',
  kind: 'checkpoint',
  exp: future,
});
const headers = (token: string, extra: Record<string, string> = {}) =>
  new Headers({ authorization: `Bearer ${token}`, ...extra });
const trusted = (
  pathname: string,
  token: string,
  method: string | undefined,
  extra: Record<string, string> = {}
) =>
  isTrustedRealtimeServiceRequest(
    pathname,
    headers(token, extra),
    method,
    secret
  );

describe('verifyRealtimeServiceTicket', () => {
  it('accepts a signed, unexpired ticket on its own route', () => {
    expect(
      verifyRealtimeServiceTicket(DOCUMENT, documentTicket, secret)
    ).toEqual({
      kind: 'document-checkpoint',
      exp: future,
    });
    expect(
      verifyRealtimeServiceTicket(PROGRAMMING, programmingTicket, secret)?.kind
    ).toBe('checkpoint');
    expect(
      verifyRealtimeServiceTicket(
        PROGRAMMING,
        sign({
          aud: 'tuturuuu.collaboration',
          kind: 'runner-files',
          exp: future,
        }),
        secret
      )?.kind
    ).toBe('runner-files');
  });
  it('binds audience and kind to the route (full cross-product)', () => {
    const audiences = [
      'tuturuuu.channels',
      'tuturuuu.collaboration',
      'tuturuuu.meet',
    ];
    const kinds = [
      'document-checkpoint',
      'checkpoint',
      'runner-files',
      'join',
      'publish',
    ];
    const accepted: string[] = [];
    for (const pathname of [DOCUMENT, PROGRAMMING])
      for (const aud of audiences)
        for (const kind of kinds)
          if (
            verifyRealtimeServiceTicket(
              pathname,
              sign({ aud, kind, exp: future }),
              secret
            )
          )
            accepted.push(`${pathname} ${aud} ${kind}`);
    expect(accepted.sort()).toEqual([
      `${DOCUMENT} tuturuuu.channels document-checkpoint`,
      `${PROGRAMMING} tuturuuu.collaboration checkpoint`,
      `${PROGRAMMING} tuturuuu.collaboration runner-files`,
    ]);
  });
  it('rejects wrong secrets, expiry, missing exp and malformed tokens', () => {
    expect(
      verifyRealtimeServiceTicket(DOCUMENT, documentTicket, 'other')
    ).toBeNull();
    expect(
      verifyRealtimeServiceTicket(DOCUMENT, documentTicket, undefined)
    ).toBeNull();
    expect(
      verifyRealtimeServiceTicket(DOCUMENT, documentTicket, ' ')
    ).toBeNull();
    expect(
      verifyRealtimeServiceTicket(
        DOCUMENT,
        sign({
          aud: 'tuturuuu.channels',
          kind: 'document-checkpoint',
          exp: future - 60,
        }),
        secret
      )
    ).toBeNull();
    expect(
      verifyRealtimeServiceTicket(
        DOCUMENT,
        sign({ aud: 'tuturuuu.channels', kind: 'document-checkpoint' }),
        secret
      )
    ).toBeNull();
    expect(
      verifyRealtimeServiceTicket(DOCUMENT, 'eyJhIjoxfQ.c2ln', secret)
    ).toBeNull();
    expect(
      verifyRealtimeServiceTicket(DOCUMENT, 'not-a-token', secret)
    ).toBeNull();
    expect(
      verifyRealtimeServiceTicket(DOCUMENT, `${documentTicket}.extra`, secret)
    ).toBeNull();
    expect(verifyRealtimeServiceTicket(DOCUMENT, '', secret)).toBeNull();
    expect(verifyRealtimeServiceTicket(DOCUMENT, null, secret)).toBeNull();
  });
  it('rejects an ordinary Supabase-style JWT even when signed with the secret', () => {
    const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ1c2VyIn0', 'c2ln'].join(
      '.'
    );
    expect(verifyRealtimeServiceTicket(DOCUMENT, jwt, secret)).toBeNull();
    const signedJwtShape = sign({
      sub: 'user',
      role: 'authenticated',
      exp: future,
    });
    expect(
      verifyRealtimeServiceTicket(DOCUMENT, signedJwtShape, secret)
    ).toBeNull();
  });
});

describe('isTrustedRealtimeServiceRequest', () => {
  it('trusts only a POST to the exact route with a matching ticket', () => {
    expect(trusted(DOCUMENT, documentTicket, 'POST')).toBe(true);
    expect(trusted(PROGRAMMING, programmingTicket, 'POST')).toBe(true);
    expect(trusted(DOCUMENT, programmingTicket, 'POST')).toBe(false);
    expect(trusted(PROGRAMMING, documentTicket, 'POST')).toBe(false);
  });
  it('fails closed for every other method, including an unknown one', () => {
    for (const method of [
      'GET',
      'PUT',
      'PATCH',
      'DELETE',
      'OPTIONS',
      'HEAD',
      'post',
      undefined,
    ])
      expect(trusted(DOCUMENT, documentTicket, method)).toBe(false);
  });
  it('matches the pathname exactly: no encoding, case, slash, prefix or suffix variants', () => {
    for (const pathname of [
      '/api/v1/realtime/documents/checkpoint/',
      '/api/v1/realtime/documents/checkpoint/extra',
      '/api/v1/realtime/documents/checkpoint%2F',
      '/api/v1/realtime/documents/%63heckpoint',
      '/API/v1/realtime/documents/checkpoint',
      '/api/v1/realtime/Documents/checkpoint',
      '/prefix/api/v1/realtime/documents/checkpoint',
      '//api/v1/realtime/documents/checkpoint',
      '/api/v1/realtime/documents/checkpoint.json',
      '/api/v1/realtime/documents/checkpoints',
      '/api/v1/realtime/documents',
      '/api/v1/workspaces',
      '',
    ])
      expect(trusted(pathname, documentTicket, 'POST'), pathname).toBe(false);
    expect([...REALTIME_SERVICE_TICKET_ROUTES].sort()).toEqual([
      EXPORT,
      SOURCE,
      DOCUMENT,
      '/api/v1/realtime/meet/event-room-policy',
      PROGRAMMING,
      WHITEBOARD,
    ]);
  });
  it('trusts only a whiteboard checkpoint ticket on the whiteboard route', () => {
    expect(trusted(WHITEBOARD, whiteboardTicket, 'POST')).toBe(true);
    expect(trusted(WHITEBOARD, whiteboardTicket, 'GET')).toBe(false);
    expect(trusted(WHITEBOARD, documentTicket, 'POST')).toBe(false);
    expect(trusted(WHITEBOARD, programmingTicket, 'POST')).toBe(false);
    expect(trusted(DOCUMENT, whiteboardTicket, 'POST')).toBe(false);
    expect(
      trusted(
        WHITEBOARD,
        sign({ aud: 'tuturuuu.meet.whiteboard', kind: 'join', exp: future }),
        'POST'
      )
    ).toBe(false);
  });
  it('ignores the User-Agent: the ticket, not a spoofable header, is the credential', () => {
    expect(
      trusted(DOCUMENT, documentTicket, 'POST', { 'user-agent': '' })
    ).toBe(true);
    expect(
      trusted(DOCUMENT, documentTicket, 'POST', { 'user-agent': 'Mozilla/5.0' })
    ).toBe(true);
    expect(
      isTrustedRealtimeServiceRequest(DOCUMENT, new Headers(), 'POST', secret)
    ).toBe(false);
    expect(
      isTrustedRealtimeServiceRequest(
        DOCUMENT,
        new Headers({ authorization: `Basic ${documentTicket}` }),
        'POST',
        secret
      )
    ).toBe(false);
    expect(
      isTrustedRealtimeServiceRequest(
        DOCUMENT,
        new Headers({ authorization: `Bearer ${documentTicket} trailing` }),
        'POST',
        secret
      )
    ).toBe(false);
  });
  it('rejects a valid ticket under a different secret', () => {
    expect(
      isTrustedRealtimeServiceRequest(
        DOCUMENT,
        headers(documentTicket),
        'POST',
        'other'
      )
    ).toBe(false);
    expect(
      isTrustedRealtimeServiceRequest(
        DOCUMENT,
        headers(documentTicket),
        'POST',
        undefined
      )
    ).toBe(false);
  });
});

it('authenticates exact Playground callbacks with a bounded lifetime', () => {
  const scopedKey = 'synthetic-playground-ticket-key-long-enough';
  const source = sign(
    {
      aud: 'tuturuuu.meet.playground-source',
      kind: 'playground-source',
      exp: future,
    },
    scopedKey
  );
  const writeback = sign(
    {
      aud: 'tuturuuu.meet.playground-export',
      kind: 'playground-export',
      exp: future,
    },
    scopedKey
  );
  const trustedCallback = (path: string, value: string, method = 'POST') =>
    isTrustedRealtimeServiceRequest(path, headers(value), method, scopedKey);
  expect(trustedCallback(SOURCE, source)).toBe(true);
  expect(trustedCallback(EXPORT, writeback)).toBe(true);
  expect(trustedCallback(EXPORT, source)).toBe(false);
  expect(trustedCallback(SOURCE, source, 'GET')).toBe(false);
  expect(trustedCallback(PROGRAMMING, writeback)).toBe(false);
  const long = sign(
    {
      aud: 'tuturuuu.meet.playground-source',
      kind: 'playground-source',
      exp: future + 60,
    },
    scopedKey
  );
  expect(trustedCallback(SOURCE, long)).toBe(false);
  const weak = sign(
    {
      aud: 'tuturuuu.meet.playground-source',
      kind: 'playground-source',
      exp: future,
    },
    secret
  );
  expect(trusted(SOURCE, weak, 'POST')).toBe(false);
});

describe('Meet per-speaker outbox credential', () => {
  const now = Date.now();
  const seconds = Math.floor(now / 1000);
  const outbox = (claims: Record<string, unknown>) =>
    sign({
      aud: 'meet-service',
      purpose: 'self-outbox',
      roomId: 'ws:meeting',
      exp: seconds + 60,
      ...claims,
    });
  const request = (
    token: string | null,
    method = 'POST',
    path = MEET_SELF_OUTBOX_PATH
  ) =>
    isTrustedMeetSelfOutboxRequest(
      path,
      new Headers(token ? { authorization: `Bearer ${token}` } : {}),
      method,
      secret,
      now
    );

  it('trusts only a POST to the outbox path with a valid credential', () => {
    expect(verifyMeetSelfOutboxTicket(outbox({}), secret, now)).toEqual({
      roomId: 'ws:meeting',
      exp: seconds + 60,
    });
    expect(request(outbox({}))).toBe(true);
  });

  it.each([
    ['missing', null],
    ['wrong secret', outbox({}).replace(/\.[^.]+$/, '.AAAA')],
    ['wrong audience', outbox({ aud: 'tuturuuu.channels' })],
    ['wrong purpose', outbox({ purpose: 'attendance-ledger' })],
    ['empty room', outbox({ roomId: '' })],
    ['expired', outbox({ exp: seconds - 1 })],
    ['too long-lived', outbox({ exp: seconds + 91 })],
    ['a document ticket', documentTicket],
  ])('refuses a %s credential', (_label, token) => {
    expect(request(token)).toBe(false);
  });

  it('refuses another method or path', () => {
    for (const method of ['GET', 'PUT'])
      expect(request(outbox({}), method)).toBe(false);
    expect(
      isTrustedMeetSelfOutboxRequest(
        MEET_SELF_OUTBOX_PATH,
        new Headers({ authorization: `Bearer ${outbox({})}` }),
        undefined,
        secret,
        now
      )
    ).toBe(false);
    for (const path of [
      '/api/meet-ai/self/outbox/',
      '/api/meet-ai/self/outbox/x',
      '/api/meet-ai/SELF/outbox',
      DOCUMENT,
    ])
      expect(request(outbox({}), 'POST', path)).toBe(false);
  });

  it('is part of the default proxy bypass rules', () => {
    process.env.MEET_REALTIME_TOKEN_SECRET = secret;
    const headers = new Headers({
      authorization: `Bearer ${sign({
        aud: 'meet-service',
        purpose: 'self-outbox',
        roomId: 'ws:meeting',
        exp: Math.floor(Date.now() / 1000) + 60,
      })}`,
    });
    expect(
      DEFAULT_TRUSTED_BYPASS_RULES.some((rule) =>
        rule.matches(MEET_SELF_OUTBOX_PATH, headers, 'POST')
      )
    ).toBe(true);
    expect(
      DEFAULT_TRUSTED_BYPASS_RULES.some((rule) =>
        rule.matches(MEET_SELF_OUTBOX_PATH, headers, 'GET')
      )
    ).toBe(false);
  });
});

describe('Meet chat-upload cleanup credential', () => {
  const now = Date.now();
  const seconds = Math.floor(now / 1000);
  const ticket = sign({
    aud: 'meet-service',
    purpose: 'chat-upload-delete',
    roomId: 'ws:meeting',
    exp: seconds + 60,
  });
  const headers = new Headers({ authorization: `Bearer ${ticket}` });

  it('trusts only a POST to the cleanup path', () => {
    process.env.MEET_REALTIME_TOKEN_SECRET = secret;
    expect(
      isTrustedMeetChatUploadCleanupRequest(
        MEET_CHAT_UPLOAD_CLEANUP_PATH,
        headers,
        'POST',
        secret,
        now
      )
    ).toBe(true);
    expect(
      isTrustedMeetChatUploadCleanupRequest(
        MEET_SELF_OUTBOX_PATH,
        headers,
        'POST',
        secret,
        now
      )
    ).toBe(false);
    expect(
      DEFAULT_TRUSTED_BYPASS_RULES.some((rule) =>
        rule.matches(MEET_CHAT_UPLOAD_CLEANUP_PATH, headers, 'POST')
      )
    ).toBe(true);
  });
});
