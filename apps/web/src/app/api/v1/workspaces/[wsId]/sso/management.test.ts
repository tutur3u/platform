// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { X509Certificate } from 'node:crypto';
import { fixture } from '../../../../../../../../../packages/sso/src/__tests__/fixture';
import { PUT as activate } from './clients/[clientId]/activation/route';
import { PUT as assign } from './clients/[clientId]/assignments/route';
import { PUT as approveEmail } from './clients/[clientId]/emails/route';
import {
  PUT as changeKey,
  POST as registerKey,
} from './clients/[clientId]/keys/route';
import { GET as detail, PATCH as update } from './clients/[clientId]/route';
import { POST as create, GET as list } from './clients/route';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  member: vi.fn(),
  memberFilter: vi.fn(),
  permission: vi.fn(),
  rpc: vi.fn(),
  principal: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@/lib/sso/identity', () => ({ managementPrincipal: mocks.principal }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser },
    rpc: mocks.permission,
    from: () => ({
      select: () => {
        const query = {
          eq: (...filter: string[]) => {
            mocks.memberFilter(...filter);
            return query;
          },
          maybeSingle: mocks.member,
        };
        return query;
      },
    }),
  }),
  createAdminClient: async () => ({ rpc: mocks.rpc }),
}));
const fingerprint = (certificate: string) =>
  new X509Certificate(certificate).fingerprint256
    .replaceAll(':', '')
    .toLowerCase();
const wsId = '00000000-0000-4000-8000-000000000002';
const userId = '00000000-0000-4000-8000-000000000004';
const clientId = '00000000-0000-4000-8000-000000000001';
const context = { params: Promise.resolve({ wsId, clientId }) };
const input = {
  displayName: 'Claude',
  entityId: 'urn:workos:test',
  acsUrl: 'https://sp.example.test/acs',
  domains: ['example.test'],
  nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
  requestSigning: { mode: 'unsigned' },
};
const client = {
  ...input,
  id: clientId,
  enabled: false,
  revision: 1,
  requestSigningMode: 'unsigned',
  spCertificate: null,
};
const request = (
  body?: unknown,
  method = 'POST',
  headers: Record<string, string> = {}
) =>
  new Request(
    `https://idp.example.test/api/v1/workspaces/${wsId}/sso/clients`,
    {
      method: body === undefined ? 'GET' : method,
      headers: {
        origin: 'https://idp.example.test',
        'content-type': 'application/json',
        ...headers,
      },
      ...(body === undefined
        ? {}
        : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    }
  );
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('SSO_SAML_ENABLED', 'false');
  vi.stubEnv('SSO_SAML_ORIGIN', 'https://idp.example.test/');
  mocks.getUser.mockResolvedValue({
    data: { user: { id: userId } },
    error: null,
  });
  mocks.member.mockResolvedValue({ data: { type: 'MEMBER' }, error: null });
  mocks.permission.mockResolvedValue({ data: true, error: null });
  mocks.principal.mockResolvedValue({
    userId,
    mfaAt: Math.floor(Date.now() / 1000),
  });
  mocks.rpc.mockImplementation(async (name) => ({
    error: null,
    data:
      name === 'sso_management_overview'
        ? { clients: [client] }
        : name === 'sso_management_detail'
          ? { members: [], keys: [], audit: [] }
          : { id: clientId, revision: 2 },
  }));
});

describe('SSO management authorization', () => {
  it.each([list, detail])('requires authenticated reads', async (handler) => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await handler(request(), context)).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each([
    list,
    detail,
    create,
    update,
    assign,
    activate,
    registerKey,
    changeKey,
    approveEmail,
  ])(
    'denies non-admin member without management permission',
    async (handler) => {
      mocks.permission.mockResolvedValue({ data: false, error: null });
      expect((await handler(request(input), context)).status).toBe(403);
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );
  it('checks the membership and permission of the signed-in user', async () => {
    expect((await list(request(), context)).status).toBe(200);
    expect(mocks.memberFilter.mock.calls).toEqual([
      ['ws_id', wsId],
      ['user_id', userId],
    ]);
    expect(mocks.permission).toHaveBeenCalledExactlyOnceWith(
      'has_workspace_permission',
      {
        p_ws_id: wsId,
        p_user_id: userId,
        p_permission: 'manage_sso_clients',
      }
    );
  });
  it('denies guests even with broad permissions', async () => {
    mocks.member.mockResolvedValue({ data: { type: 'GUEST' }, error: null });
    expect((await list(request(), context)).status).toBe(403);
    expect(mocks.permission).not.toHaveBeenCalled();
  });
  it('denies other-workspace access before admin reads', async () => {
    mocks.member.mockResolvedValue({ data: null, error: null });
    expect((await detail(request(), context)).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('does not turn membership lookup faults into authorization denials', async () => {
    mocks.member.mockResolvedValue({
      data: null,
      error: { message: 'sensitive' },
    });
    const result = await list(request(), context);
    expect(result.status).toBe(503);
    expect(await result.text()).not.toContain('sensitive');
  });
  it('binds child reads to canonical workspace and actor', async () => {
    await detail(request(), context);
    expect(mocks.rpc).toHaveBeenCalledWith('sso_management_detail', {
      p_ws_id: wsId,
      p_actor_id: userId,
      p_client_id: clientId,
    });
  });
  it('denies foreign client with sanitized RPC error', async () => {
    mocks.rpc.mockResolvedValue({
      error: { code: '42501', message: 'secret details' },
    });
    const result = await detail(request(), context);
    expect(result.status).toBe(403);
    expect(await result.json()).toEqual({ error: 'sso_forbidden' });
  });
  it.each([
    create,
    update,
    assign,
    activate,
    registerKey,
    changeKey,
    approveEmail,
  ])('requires fresh MFA for mutations', async (handler) => {
    mocks.principal.mockResolvedValue({
      userId,
      mfaAt: Math.floor(Date.now() / 1000) - 601,
    });
    const result = await handler(request(input), context);
    expect(result.status).toBe(403);
    expect(await result.json()).toEqual({ error: 'sso_mfa_required' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe('the verified actor', () => {
  const writes = [
    create,
    update,
    assign,
    activate,
    registerKey,
    changeKey,
    approveEmail,
  ];
  it.each(writes)('must be the signed-in manager', async (handler) => {
    mocks.principal.mockResolvedValue({
      userId: '00000000-0000-4000-8000-0000000000ff',
      mfaAt: Math.floor(Date.now() / 1000),
    });
    const result = await handler(request(input), context);
    expect(result.status).toBe(403);
    expect(await result.json()).toEqual({ error: 'sso_forbidden' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe('SSO management contracts', () => {
  it('shows the live global flag without changing it', async () => {
    expect(await (await list(request(), context)).json()).toMatchObject({
      globalEnabled: false,
    });
    vi.stubEnv('SSO_SAML_ENABLED', 'true');
    expect(await (await list(request(), context)).json()).toMatchObject({
      globalEnabled: true,
    });
  });
  it('always creates disabled and stamps actor server-side', async () => {
    expect((await create(request(input), context)).status).toBe(201);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'sso_save_saml_client',
      expect.objectContaining({
        p_enabled: false,
        p_expected_revision: 0,
        p_actor_id: userId,
        p_ws_id: wsId,
        p_acs_url: input.acsUrl,
      })
    );
  });
  it.each([
    { ...input, enabled: true },
    { ...input, actorId: userId },
    { ...input, acsUrl: 'https://sp.example.test/acs#fragment' },
    { ...input, nameIdFormat: 'email' },
    {
      ...input,
      requestSigning: { mode: 'required', certificate: 'not a certificate' },
    },
  ])('rejects untrusted create input', async (body) => {
    expect((await create(request(body), context)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('rejects malformed JSON', async () => {
    expect((await create(request('{'), context)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('rejects cross-origin writes', async () => {
    expect(
      (
        await create(
          request(input, 'POST', { origin: 'https://evil.test' }),
          context
        )
      ).status
    ).toBe(403);
    expect(mocks.principal).not.toHaveBeenCalled();
  });
  it('requires explicit confirmation before enabling', async () => {
    expect(
      (await activate(request({ expectedRevision: 1, enabled: true }), context))
        .status
    ).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('allows confirmed client enable while global flag stays off', async () => {
    expect(
      (
        await activate(
          request({ expectedRevision: 1, enabled: true, confirmEnable: true }),
          context
        )
      ).status
    ).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'sso_set_client_enabled',
      expect.objectContaining({ p_enabled: true, p_expected_revision: 1 })
    );
    expect(process.env.SSO_SAML_ENABLED).toBe('false');
  });
  it('disables without resubmitting or replacing trust configuration', async () => {
    expect(
      (
        await activate(
          request({ expectedRevision: 1, enabled: false }),
          context
        )
      ).status
    ).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('sso_set_client_enabled', {
      p_ws_id: wsId,
      p_actor_id: userId,
      p_client_id: clientId,
      p_expected_revision: 1,
      p_enabled: false,
    });
  });
  it.each(['PT409', '40001'])(
    'keeps stale revision conflicts explicit (%s)',
    async (code) => {
      mocks.rpc.mockResolvedValue({ error: { code } });
      const result = await update(
        request({ ...input, expectedRevision: 1, enabled: false }),
        context
      );
      expect(result.status).toBe(409);
      expect(await result.json()).toEqual({ error: 'sso_revision_conflict' });
    }
  );
  const email = 'person@example.test';
  const person = {
    p_ws_id: wsId,
    p_actor_id: userId,
    p_client_id: clientId,
    p_user_id: userId,
  };
  it.each([
    ['a guest', '42501', 403, 'sso_forbidden'],
    ['an address that changed', 'PT409', 409, 'sso_revision_conflict'],
  ])('refuses to name %s', async (_, code, status, error) => {
    mocks.rpc.mockResolvedValue({ error: { code } });
    const result = await assign(
      request({ userId, expectedRevision: 0, active: true, email }),
      context
    );
    expect(result.status).toBe(status);
    expect(await result.json()).toEqual({ error });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('sso_assign_person', {
      ...person,
      p_expected_revision: 0,
      p_email: email,
    });
  });
  it.each([
    { active: true },
    { active: true, email: null },
    { active: true, email: 'not an address' },
    { active: false, email },
  ])('refuses an assignment that does not fit: %j', async (body) => {
    const result = await assign(
      request({ userId, expectedRevision: 0, ...body }),
      context
    );
    expect(result.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('removes a person without an address', async () => {
    const body = { userId, expectedRevision: 3, active: false };
    expect((await assign(request(body), context)).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('sso_set_assignment', {
      ...person,
      p_expected_revision: 3,
      p_active: false,
    });
  });
  it('strips unexpected audit and roster data from RPC projection', async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        members: [],
        keys: [],
        audit: [
          {
            id: clientId,
            eventType: 'client.created',
            revision: 1,
            createdAt: '2026-10-22T00:00:00Z',
            email: 'private@example.test',
            transaction_id: 'secret',
          },
        ],
        private_key: 'sensitive',
      },
      error: null,
    });
    const body = await (await detail(request(), context)).json();
    expect(JSON.stringify(body)).not.toMatch(/private|secret|sensitive/);
    expect(body.setup).toEqual({
      metadataUrl: `https://idp.example.test/api/v1/sso/saml/${clientId}/metadata`,
      entityId: `https://idp.example.test/api/v1/sso/saml/${clientId}/metadata`,
      ssoUrl: `https://idp.example.test/api/v1/sso/saml/${clientId}/sso`,
    });
  });
  it('never builds setup URLs from request Host', async () => {
    vi.stubEnv('SSO_SAML_ORIGIN', '');
    const body = await (await detail(request(), context)).json();
    expect(body.setup).toBeNull();
  });
});

describe('NameID format', () => {
  const save = () =>
    mocks.rpc.mock.calls.find(([name]) => name === 'sso_save_saml_client')?.[1];
  it('sends email explicitly and leaves persistent to the database default', async () => {
    const email = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';
    await create(request({ ...input, nameIdFormat: email }), context);
    expect(save()).toMatchObject({ p_name_id_format: email });
    mocks.rpc.mockClear();
    await create(request(input), context);
    expect(save()).not.toHaveProperty('p_name_id_format');
  });
  it('accepts an opaque SP entity ID', async () => {
    const entityId = 'opaqueEntity0123456789';
    expect(
      (await create(request({ ...input, entityId }), context)).status
    ).toBe(201);
    expect(save()).toMatchObject({ p_entity_id: entityId });
  });
});

describe('signing keys', () => {
  const { certificate, privateKey } = fixture();
  const list = (client: string, ...certificates: string[]) =>
    vi.stubEnv(
      'SSO_SAML_TRUSTED_CERTIFICATES',
      JSON.stringify({ [client]: certificates.map(fingerprint) })
    );
  const stored = (publicCertificate: string) => ({
    kid: 'claude-1',
    status: 'pending',
    revision: 2,
    publicCertificate,
    notBefore: '',
    notAfter: '',
    createdAt: '',
    activatedAt: null,
    retiredAt: null,
    revokedAt: null,
  });
  const holding = (publicCertificate: string) =>
    mocks.rpc.mockImplementation(async (name) => ({
      error: null,
      data:
        name === 'sso_management_detail'
          ? { members: [], keys: [stored(publicCertificate)], audit: [] }
          : {},
    }));
  beforeEach(() => {
    list(clientId, certificate);
    holding(certificate);
  });
  it.each([
    ['no list', () => vi.stubEnv('SSO_SAML_TRUSTED_CERTIFICATES', '')],
    [
      'a malformed list',
      () => vi.stubEnv('SSO_SAML_TRUSTED_CERTIFICATES', '{'),
    ],
    ['another certificate listed', () => list(clientId, fixture().certificate)],
    [
      'the certificate listed for another client',
      () => list('00000000-0000-4000-8000-0000000000aa', certificate),
    ],
  ])('refuses to register or promote with %s', async (_, arrange) => {
    arrange();
    for (const response of [
      await registerKey(request({ kid: 'claude-1', certificate }), context),
      await changeKey(
        request({ kid: 'claude-1', expectedRevision: 2, action: 'promote' }),
        context
      ),
    ]) {
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: 'sso_certificate_not_listed',
      });
    }
    const written = mocks.rpc.mock.calls.map(([name]) => name);
    expect(written).not.toContain('sso_register_signing_key');
    expect(written).not.toContain('sso_change_signing_key');
  });
  it('can always revoke an unlisted key', async () => {
    holding(fixture().certificate);
    const body = { kid: 'claude-1', expectedRevision: 2, action: 'revoke' };
    expect((await changeKey(request(body), context)).status).toBe(200);
  });
  it('registers a public certificate with its own validity dates', async () => {
    const result = await registerKey(
      request({ kid: 'claude-1', certificate }),
      context
    );
    expect(result.status).toBe(201);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'sso_register_signing_key',
      {
        p_ws_id: wsId,
        p_actor_id: userId,
        p_client_id: clientId,
        p_kid: 'claude-1',
        p_public_certificate: certificate,
        p_not_before: expect.stringMatching(/^20/),
        p_not_after: expect.stringMatching(/^20/),
      }
    );
  });
  it.each([
    ['a private key', { kid: 'claude-1', certificate: privateKey }],
    [
      'a private key beside the certificate',
      { kid: 'claude-1', certificate: `${certificate}\n${privateKey}` },
    ],
    ['an ambiguous key ID', { kid: 'Claude_1', certificate }],
    ['an extra field', { kid: 'claude-1', certificate, privateKey }],
  ])('refuses %s without storing or echoing it', async (_, body) => {
    const result = await registerKey(request(body), context);
    expect(result.status).toBe(400);
    expect(await result.json()).toEqual({ error: 'sso_invalid_input' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(['promote', 'revoke'])(
    'can %s one exact revision',
    async (action) => {
      const result = await changeKey(
        request({ kid: 'claude-1', expectedRevision: 2, action }),
        context
      );
      expect(result.status).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledWith('sso_change_signing_key', {
        p_ws_id: wsId,
        p_actor_id: userId,
        p_client_id: clientId,
        p_kid: 'claude-1',
        p_expected_revision: 2,
        p_action: action,
      });
    }
  );
  it('refuses any other key action', async () => {
    const body = { kid: 'claude-1', expectedRevision: 2, action: 'activate' };
    expect((await changeKey(request(body), context)).status).toBe(400);
  });
});

describe('address approval', () => {
  const body = { userId, expectedRevision: 1, email: 'new@example.test' };
  it('approves the exact address the manager saw', async () => {
    expect((await approveEmail(request(body), context)).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('sso_approve_email', {
      p_ws_id: wsId,
      p_actor_id: userId,
      p_client_id: clientId,
      p_user_id: userId,
      p_expected_revision: 1,
      p_email: 'new@example.test',
    });
  });
  it('reports an address the database will not approve', async () => {
    mocks.rpc.mockResolvedValue({ error: { code: '42501' }, data: null });
    expect((await approveEmail(request(body), context)).status).toBe(403);
  });
});
