import { createHmac, randomUUID } from 'node:crypto';
import { workspaceMembershipProjection } from '../../../scripts/ci/fixtures/workspace-membership-projection.mjs';

export const fixtureUserId = '46cb11ba-cf10-44db-9f66-d47a4fc9df14';
export const fixtureWorkspaceId = 'd9c23fb9-4a0d-4708-bc72-264e02f3c75a';
export const fixtureWorkspaceName = 'Synthetic Finance Workspace';
const user = {
  id: fixtureUserId,
  email: 'finance-native@example.test',
  aud: 'authenticated',
  role: 'authenticated',
  app_metadata: {},
  user_metadata: { display_name: 'Finance Native Fixture' },
  factors: [],
  created_at: '2026-10-01T00:00:00Z',
};
const workspace = {
  id: fixtureWorkspaceId,
  name: fixtureWorkspaceName,
  creator_id: fixtureUserId,
  personal: false,
  handle: 'native-fixture',
};

export function syntheticSessionHeaders(secret) {
  const token = (app) => {
    const now = Math.floor(Date.now() / 1000);
    const encode = (value) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
      typ: 'app_coordination',
      iss: 'tuturuuu',
      aud: 'tuturuuu-api',
      sub: fixtureUserId,
      email: user.email,
      origin_app: 'web',
      target_app: app,
      iat: now,
      exp: now + 3600,
      jti: randomUUID(),
      scopes: ['internal-app:session'],
    })}`;
    return `ttr_app_${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;
  };
  const finance = token('finance');
  return {
    authorization: `Bearer ${finance}`,
    cookie: `tuturuuu_app_session=${finance}; tuturuuu_web_app_session=${token('web')}`,
  };
}

const centralCookieCanary = 'fixture-central-provider-refresh';

// A renewed token keeps the time of the second step.
const secondStepAt = Math.floor(Date.now() / 1000) - 300;

export function syntheticMountedSessionHeaders(
  secret,
  aal = 'aal1',
  { age = 0, sessionId = fixtureUserId } = {}
) {
  const now = Math.floor(Date.now() / 1000) - age;
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    sub: fixtureUserId,
    email: user.email,
    role: 'authenticated',
    aud: 'authenticated',
    aal,
    ...(aal === 'aal2'
      ? { amr: [{ method: 'totp', timestamp: secondStepAt }] }
      : {}),
    iat: now,
    exp: now + 3600,
    session_id: sessionId,
  })}`;
  const token = `${unsigned}.${createHmac('sha256', secret)
    .update(unsigned)
    .digest('base64url')}`;
  const provider = encode({
    access_token: token,
    expires_at: now + 3600,
    refresh_token: centralCookieCanary,
    user,
  });
  return {
    cookie: `sb-finance-fixture-auth-token=base64-${provider}; tuturuuu_web_app_session=${centralCookieCanary}; NEXT_LOCALE=vi`,
    'accept-language': 'en',
  };
}

export function signedSsrFixtureResponse(
  request,
  calls,
  financeOrigin,
  base = '',
  { verifiedTotp = false, invoicesEnabled = false } = {}
) {
  const url = new URL(request.url);
  const providerCookie = request.headers
    .get('cookie')
    ?.match(/(?:^|;\s*)sb-[\w-]+-auth-token=base64-([\w-]+)(?:;|$)/u);
  const provider = providerCookie
    ? JSON.parse(Buffer.from(providerCookie[1], 'base64url').toString('utf8'))
    : null;
  const authenticated =
    request.headers.has('authorization') ||
    (base &&
      provider?.user?.id === fixtureUserId &&
      provider.refresh_token === '');
  const transactions = `/api/workspaces/${fixtureWorkspaceId}/transactions`;
  if (
    url.origin === financeOrigin &&
    request.method === 'GET' &&
    url.pathname === `${base}${transactions}` &&
    url.searchParams.size === 2 &&
    url.searchParams.get('itemsPerPage') === '10' &&
    url.searchParams.get('page') === '1' &&
    authenticated
  ) {
    calls.push(url.pathname);
    return Response.json([]);
  }
  if (
    url.origin === financeOrigin &&
    request.method === 'GET' &&
    url.pathname ===
      `${base}/api/workspaces/${fixtureWorkspaceId}/finance/overview` &&
    url.searchParams.size === 2 &&
    url.searchParams.get('includeConfidential') === 'true' &&
    url.searchParams.get('view') === 'date' &&
    authenticated
  ) {
    calls.push(url.pathname);
    return Response.json({
      categoryCount: 0,
      invoiceCount: 0,
      inventoryPending: [],
      inventoryReconciliation: {
        grossSales: [],
        chargebackReleases: [],
        pending: [],
        providers: [],
        refunds: [],
        chargebackHolds: [],
        netSales: [],
      },
      latestTransactionAt: null,
      netTotal: 0,
      recentExpenseCount: 0,
      recentIncomeCount: 0,
      recentNetTotal: 0,
      recentTotalExpense: 0,
      recentTotalIncome: 0,
      recentTransactionCount: 0,
      totalExpense: 0,
      totalIncome: 0,
      transactionCount: 0,
      walletCount: 0,
    });
  }
  if (
    ![
      'https://finance-fixture.invalid',
      'https://finance-ci.supabase.invalid',
    ].includes(url.origin)
  )
    return null;
  if (
    request.method === 'POST' &&
    url.pathname === '/rest/v1/rpc/_resolve_workspace_tier' &&
    !url.search &&
    request.headers.has('authorization')
  ) {
    return request.json().then(
      (args) => {
        if (
          !args ||
          Object.keys(args).length !== 1 ||
          args.p_ws_id !== fixtureWorkspaceId
        ) {
          return null;
        }
        calls.push(url.pathname);
        return Response.json('FREE');
      },
      () => null
    );
  }
  if (request.method !== 'GET') return null;
  if (
    url.pathname === `/auth/v1/admin/users/${fixtureUserId}` ||
    url.pathname === '/auth/v1/user'
  ) {
    calls.push(url.pathname);
    const verifiedUser = verifiedTotp
      ? { ...user, factors: [{ factor_type: 'totp', status: 'verified' }] }
      : user;
    return Response.json({ ...verifiedUser, user: verifiedUser });
  }
  if (base && url.pathname === '/auth/v1/.well-known/jwks.json') {
    return Response.json({ keys: [] });
  }
  if (url.pathname === '/api/v1/users/me/profile' && authenticated) {
    calls.push(url.pathname);
    return Response.json({
      ...user,
      display_name: 'Finance Native Fixture',
      default_workspace_id: fixtureWorkspaceId,
      avatar_url: null,
      full_name: 'Finance Native Fixture',
      new_email: null,
    });
  }
  if (url.pathname === '/rest/v1/workspace_secrets') {
    if (
      !request.headers.has('authorization') ||
      request.headers.get('accept')?.includes('vnd.pgrst.object') ||
      url.searchParams.size !== 3 ||
      url.searchParams.get('select') !== '*' ||
      url.searchParams.get('ws_id') !== 'eq.' + fixtureWorkspaceId ||
      url.searchParams.get('order') !== 'created_at.desc' ||
      calls.filter((path) => path === url.pathname).length >= 2
    )
      return null;
    calls.push(url.pathname);
    return Response.json([]);
  }
  if (url.pathname.startsWith('/rest/v1/')) {
    const table = url.pathname.slice('/rest/v1/'.length);
    const single = request.headers.get('accept')?.includes('vnd.pgrst.object');
    const fixtures = {
      workspaces: [
        { ...workspace, ...workspaceMembershipProjection(url, fixtureUserId) },
      ],
      workspace_members: [
        { ws_id: fixtureWorkspaceId, user_id: fixtureUserId, role: 'MEMBER' },
      ],
      workspace_configs:
        invoicesEnabled &&
        request.headers.has('authorization') &&
        !single &&
        url.searchParams.size === 3 &&
        url.searchParams.get('ws_id') === `eq.${fixtureWorkspaceId}` &&
        url.searchParams.get('id') === 'eq.ENABLE_FINANCE_INVOICES' &&
        url.searchParams.get('select') === 'value'
          ? [{ value: 'true' }]
          : [],
      workspace_user_linked_users: [],
      // A session without the second step has no approval on the phone.
      qr_login_challenges: [],
      workspace_subscription: [],
      workspace_subscriptions: [],
      workspace_products: [],
      workspace_subscription_products: [],
      users: [{ ...user, display_name: 'Finance Native Fixture' }],
      user_private_details: [{ id: fixtureUserId, email: user.email }],
    };
    if (!(table in fixtures)) return null;
    calls.push(url.pathname);
    const rows = fixtures[table];
    return Response.json(single ? (rows[0] ?? null) : rows, {
      headers: {
        'content-range': `0-${Math.max(0, rows.length - 1)}/${rows.length}`,
      },
    });
  }
  return null;
}
