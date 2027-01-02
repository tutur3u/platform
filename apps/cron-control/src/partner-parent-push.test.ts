// Phone alerts through dispatch, the ledger fence and the processor. The SQL
// queue, its lease and its limits are covered by partner-parent-notices pgTAP;
// these cases count every request a slot makes and what each one contains.
// Keys are generated per run and every ID is synthetic.
import { generateKeyPairSync, verify } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { dispatchScheduledJobs } from './dispatch';
import { findJob } from './jobs';
import { LedgerCore, localLedger, memoryLedgerStore } from './ledger';
import {
  PARENT_PUSH_CLAIM_RPC,
  PARENT_PUSH_JOB as ID,
  PARENT_PUSH_MAX_PAGES,
  PARENT_PUSH_PAGE,
  pushText,
} from './processors/partner-parent-push';

const CRON = '* * * * *';
const T0 = Date.parse('2026-12-24T10:30:00Z');
const pem = { format: 'pem', type: 'pkcs8' } as const;
const apple = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const google = generateKeyPairSync('rsa', { modulusLength: 2048 });
const base = {
  CRON_CONTROL_ENABLED_JOBS: ID,
  SUPABASE_URL: 'https://database.example.test',
  SUPABASE_SECRET_KEY: 'sb_secret_disposable',
};
const ios = {
  // As a one-line secret store keeps it.
  EASY_APNS_KEY: String(apple.privateKey.export(pem)).replaceAll('\n', '\\n'),
  EASY_APNS_KEY_ID: 'KEYID12345',
  EASY_APNS_TEAM_ID: 'TEAMID1234',
};
const android = {
  EASY_FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
    client_email: 'sender@example-project.iam.gserviceaccount.com',
    private_key: google.privateKey.export(pem),
    project_id: 'example-project',
  }),
};
const env = { ...base, ...ios, ...android };

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const claimId = uuid(999);
const phone = (platform: 'android' | 'ios', n = 1, language = 'en') => ({
  token: `synthetic-${platform}-token-${n}`,
  platform,
  language,
});
const alert = (n: number, devices: object[], change: object = {}) => ({
  noticeId: uuid(n),
  partner: 'easy',
  kind: 'report',
  updated: false,
  count: 1,
  devices,
  ...change,
});

type Provider = (token: string) => Response;
function harness(
  pages: object[][],
  provider: Provider = () => new Response('{}')
) {
  const { store } = memoryLedgerStore();
  const core = new LedgerCore(store);
  const calls: { url: string; init: RequestInit }[] = [];
  let page = 0;
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    if (url.endsWith(PARENT_PUSH_CLAIM_RPC))
      return Response.json({ claim: claimId, alerts: pages[page++] ?? [] });
    if (url.endsWith('settle_parent_portal_pushes')) return Response.json(1);
    if (url === 'https://oauth2.googleapis.com/token')
      return Response.json({ access_token: 'synthetic-access' });
    return provider(
      url.startsWith('https://api.push.apple.com/')
        ? url.split('/').at(-1)!
        : JSON.parse(String(init?.body)).message.token
    );
  });
  return {
    core,
    calls,
    run: (configured: Record<string, string> = env) =>
      dispatchScheduledJobs(CRON, T0, configured, {
        fetch: fetchMock,
        ledger: () => localLedger(core),
        now: () => T0,
        sleep: async () => {
          throw new Error('An alert must not be retried within a slot');
        },
      }),
    // Sends run at the same time, so Apple's are listed first here.
    sent: () =>
      calls
        .filter(({ url }) => /push\.apple|fcm\./u.test(url))
        .sort((a, b) => a.url.localeCompare(b.url)),
    settled: () =>
      calls
        .filter(({ url }) => url.endsWith('settle_parent_portal_pushes'))
        .map(({ init }) => JSON.parse(String(init.body))),
  };
}

afterEach(() => vi.restoreAllMocks());

it('is a registered claim-fenced job on an existing trigger', () => {
  expect(findJob(ID)).toMatchObject({
    cron: CRON,
    overlap: 'claim-fenced',
    path: `/rest/v1/rpc/${PARENT_PUSH_CLAIM_RPC}`,
    workerProcessor: ID,
  });
});

it('makes no request until a provider key is configured', async () => {
  const h = harness([[alert(1, [phone('ios')])]]);
  expect(await h.run(base)).toMatchObject([
    { outcome: 'ok', detail: { off: 1 } },
  ]);
  expect(await h.run({ ...base, CRON_CONTROL_ENABLED_JOBS: '' })).toEqual([]);
  expect(h.calls).toEqual([]);
});

it('makes one claim and signs nothing when nothing is queued', async () => {
  const h = harness([]);
  expect(await h.run()).toMatchObject([
    { outcome: 'ok', detail: { claimed: 0 } },
  ]);
  expect(h.calls).toHaveLength(1);
});

it('sends each phone the type of update in its language and nothing else', async () => {
  const h = harness([
    [
      alert(1, [phone('ios'), phone('android', 1, 'vi')], {
        kind: 'invoice',
        // Fields the claim must never carry are not passed on if it does.
        childName: 'SECRET child',
        amount: 'SECRET amount',
      }),
    ],
  ]);
  expect(await h.run()).toMatchObject([
    { outcome: 'ok', detail: { claimed: 1, delivered: 2 } },
  ]);
  const [apns, fcm] = h.sent();
  expect(apns?.url).toBe(
    'https://api.push.apple.com/3/device/synthetic-ios-token-1'
  );
  expect(JSON.parse(String(apns?.init.body))).toEqual({
    aps: {
      alert: { title: 'EASY Learning Center', body: 'A new invoice is ready.' },
      sound: 'default',
    },
  });
  expect(apns?.init.headers).toMatchObject({
    'apns-topic': 'com.tuturuuu.partner.easylearningcenter',
    'apns-push-type': 'alert',
    'apns-collapse-id': uuid(1),
  });
  expect(fcm?.url).toBe(
    'https://fcm.googleapis.com/v1/projects/example-project/messages:send'
  );
  expect(JSON.parse(String(fcm?.init.body)).message).toMatchObject({
    notification: { title: 'EASY Learning Center', body: 'Có hóa đơn mới.' },
    android: { notification: { channel_id: 'updates', tag: uuid(1) } },
  });
  expect(JSON.stringify(h.calls)).not.toContain('SECRET');
  expect(h.settled()).toEqual([
    { p_claim: claimId, p_finished: [uuid(1)], p_dead_tokens: [] },
  ]);
  for (const { init } of h.calls) expect(init.redirect).toBe('manual');
});

it('signs both provider tokens with the configured keys', async () => {
  const h = harness([[alert(1, [phone('ios'), phone('android')])]]);
  await h.run();
  const headers = new Headers(h.sent()[0]?.init.headers);
  const apns = headers.get('authorization')!.replace('bearer ', '');
  const form = h.calls.find(({ url }) => url.includes('oauth2'))?.init.body;
  const fcm = (form as URLSearchParams).get('assertion')!;
  for (const [jwt, key] of [
    [apns, { key: apple.publicKey, dsaEncoding: 'ieee-p1363' }],
    [fcm, google.publicKey],
  ] as const) {
    const [header, claims, signature] = jwt.split('.');
    expect(
      verify(
        'sha256',
        Buffer.from(`${header}.${claims}`),
        key as Parameters<typeof verify>[2],
        Buffer.from(signature!, 'base64url')
      )
    ).toBe(true);
  }
  const claims = (jwt: string) =>
    JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString());
  // Within the hour Apple accepts, and the same for a whole window.
  expect(T0 / 1000 - claims(apns).iat).toBeLessThan(40 * 60);
  expect(claims(fcm).scope).toBe(
    'https://www.googleapis.com/auth/firebase.messaging'
  );
});

it('forgets phones the providers no longer know', async () => {
  const h = harness(
    [[alert(1, [phone('ios'), phone('ios', 2)]), alert(2, [phone('android')])]],
    (token) =>
      new Response(null, {
        status: token.includes('ios-token-2')
          ? 410
          : token.includes('android')
            ? 404
            : 200,
      })
  );
  await h.run();
  const [settled, ...rest] = h.settled();
  expect(rest).toEqual([]);
  expect({
    ...settled,
    p_dead_tokens: settled.p_dead_tokens.toSorted(),
  }).toEqual({
    p_claim: claimId,
    p_finished: [uuid(1), uuid(2)],
    p_dead_tokens: ['synthetic-android-token-1', 'synthetic-ios-token-2'],
  });
});

it.each([
  ['busy', 503],
  ['limiting', 429],
])(
  'leaves an alert for its next try when a provider is %s',
  async (_, status) => {
    const h = harness(
      [
        [
          alert(1, [phone('ios')]),
          alert(2, [phone('ios', 2), phone('android')]),
        ],
      ],
      (token) =>
        new Response(null, { status: token.includes('android') ? 200 : status })
    );
    expect(await h.run()).toMatchObject([
      { outcome: 'degraded', detail: { delivered: 1, retry: 2 } },
    ]);
    // The second alert reached one phone, so it is not sent to it again.
    expect(h.settled()[0]).toMatchObject({
      p_finished: [uuid(2)],
      p_dead_tokens: [],
    });
  }
);

it('never forgets a phone for a refused alert or a missing key', async () => {
  const h = harness(
    [[alert(1, [phone('ios'), phone('android')])]],
    () => new Response(null, { status: 400 })
  );
  await h.run({ ...base, ...ios });
  expect(h.sent()).toHaveLength(1);
  expect(h.settled()[0]).toMatchObject({
    p_finished: [uuid(1)],
    p_dead_tokens: [],
  });
});

it('bounds a slot to four full pages', async () => {
  const full = Array.from({ length: PARENT_PUSH_PAGE }, (_, index) =>
    alert(index + 1, [phone('ios', index)])
  );
  const h = harness(Array(PARENT_PUSH_MAX_PAGES + 2).fill(full));
  await h.run();
  expect(h.sent()).toHaveLength(PARENT_PUSH_MAX_PAGES * PARENT_PUSH_PAGE);
  expect(h.settled()).toHaveLength(PARENT_PUSH_MAX_PAGES);
});

it('honors a durable stop before the next claim', async () => {
  const full = Array.from({ length: PARENT_PUSH_PAGE }, (_, index) =>
    alert(index + 1, [phone('ios', index)])
  );
  const h = harness([full, full], () => {
    h.core.stop(ID, 'operator');
    return new Response('{}');
  });
  expect(await h.run()).toMatchObject([{ outcome: 'stopped' }]);
  // What was sent is settled, so a resume does not send it again.
  expect(h.settled()).toHaveLength(1);
  expect(h.sent()).toHaveLength(PARENT_PUSH_PAGE);
});

it.each([
  ['an unknown partner', [alert(1, [phone('ios')], { partner: 'other' })]],
  ['a broken token', [alert(1, [{ ...phone('ios'), token: 'a b' }])]],
  ['too many phones', [alert(1, Array(6).fill(phone('ios')))]],
  [
    'an oversized page',
    Array.from({ length: PARENT_PUSH_PAGE + 1 }, (_, n) => alert(n, [])),
  ],
])('sends nothing for %s', async (_, alerts) => {
  const h = harness([alerts]);
  expect(await h.run()).toMatchObject([{ outcome: 'unknown' }]);
  expect(h.calls).toHaveLength(1);
});

it('tells parents that homework was returned', async () => {
  const h = harness([[alert(1, [phone('ios')], { kind: 'homework' })]]);
  expect(await h.run()).toMatchObject([
    { outcome: 'ok', detail: { claimed: 1, delivered: 1 } },
  ]);
  expect(JSON.parse(String(h.sent()[0]?.init.body)).aps.alert.body).toBe(
    'Homework was returned.'
  );
});

it('words one, several and corrected updates differently', () => {
  const text = (count: number, updated: boolean, language: 'en' | 'vi') =>
    pushText({ kind: 'grade', count, updated }, language);
  expect([
    text(1, false, 'en'),
    text(3, false, 'en'),
    text(1, true, 'vi'),
  ]).toEqual([
    'A new grade is ready.',
    'New grades are ready.',
    'Điểm vừa được cập nhật.',
  ]);
});
