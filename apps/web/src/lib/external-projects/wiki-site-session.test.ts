import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cmsOrCli: vi.fn(),
  verify: vi.fn(),
}));
vi.mock('@tuturuuu/auth/app-session', () => ({
  verifyAppSessionRequest: mocks.verify,
}));
vi.mock('./root-access', () => ({ verifyCmsOrCliSession: mocks.cmsOrCli }));

import {
  isWikiSiteOperation,
  verifyWorkspaceExternalProjectSession,
} from './wiki-site-session';

const WS = '8e3dfc85-4fc0-4c9d-9e92-12bc8a404102';
const OTHER_WS = '11111111-1111-4111-8111-111111111111';
const ID = '0f6f7f53-2b0e-4d1c-9d5e-0e6b1b7f1a2c';
const origin = 'https://tuturuuu.com/api/v1/workspaces';
const base = `${origin}/${WS}/external-projects`;
const req = (method: string, path: string) =>
  new Request(`${base}${path}`, { method });
const isOp = (method: string, path: string) =>
  isWikiSiteOperation(req(method, path), WS);

const denied = { ok: false, error: 'Missing app session' };
const wiki = { ok: true, claims: { sub: 'user', target_app: 'wiki' } };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cmsOrCli.mockReturnValue(denied);
  mocks.verify.mockReturnValue(wiki);
});

describe('Wiki site operations', () => {
  it.each([
    ['GET', '?view=content'],
    ['GET', '/summary'],
    ['GET', '/entries'],
    ['POST', '/entries'],
    ['PATCH', `/entries/${ID}`],
    ['DELETE', `/entries/${ID}`],
    ['POST', `/entries/${ID}/publish`],
    ['POST', '/blocks'],
    ['PATCH', `/blocks/${ID}`],
    ['POST', '/assets'],
    ['POST', '/assets/upload-url'],
  ])('admits %s %s', (method, path) => {
    expect(isOp(method, path)).toBe(true);
  });

  it.each([
    ['GET', ''],
    ['GET', '?view=full'],
    ['GET', '?view=content&view=full'],
    ['HEAD', '/summary'],
    ['DELETE', ''],
    ['POST', '/summary'],
  ])('refuses the studio read and summary outside %s %s', (method, path) => {
    expect(isOp(method, path)).toBe(false);
  });

  it.each([
    ['trailing slash', 'GET', '/entries/'],
    ['trailing slash on the base', 'GET', '/?view=content'],
    ['doubled slash', 'GET', '//entries'],
    ['doubled slash inside', 'PATCH', `/entries//${ID}`],
    ['encoded slash', 'POST', `/entries%2F${ID}%2Fpublish`],
    ['encoded slash after an id', 'PATCH', `/entries/${ID}%2Fbundle`],
    ['upper-case route', 'GET', '/ENTRIES'],
    ['mixed-case route', 'POST', '/Blocks'],
    ['upper-case id', 'DELETE', `/entries/${ID.toUpperCase()}`],
    ['lower-case method', 'patch', `/entries/${ID}`],
    ['extra segment', 'PATCH', `/entries/${ID}/extra`],
    ['non-uuid id', 'PATCH', '/entries/not-a-uuid'],
  ])('refuses a %s', (_case, method, path) => {
    expect(isOp(method, path)).toBe(false);
  });

  it.each([
    ['POST', '/entries/batch'],
    ['PATCH', '/entries/batch'],
    ['POST', '/entries/bulk'],
    ['PUT', '/entries/bundle'],
    ['POST', '/entries/bundle'],
    ['PUT', `/entries/${ID}/bundle`],
    ['POST', `/entries/${ID}/duplicate`],
    ['GET', `/entries/${ID}/page-versions`],
    ['DELETE', `/blocks/${ID}`],
    ['DELETE', `/assets/${ID}`],
    ['POST', '/assets/import-jobs'],
    ['POST', '/collections'],
    ['DELETE', `/collections/${ID}`],
    ['POST', '/field-definitions'],
    ['POST', '/relation-definitions'],
  ])('refuses the content operation %s %s', (method, path) => {
    expect(isOp(method, path)).toBe(false);
  });

  it.each([
    ['POST', '/setup'],
    ['GET', '/members'],
    ['POST', '/members/access'],
    ['GET', '/members/enhanced'],
    ['POST', '/members/invite'],
    ['GET', '/members/roles'],
    ['POST', '/members/roles'],
    ['PUT', '/members/roles/default'],
    ['GET', '/email-policy'],
    ['PUT', '/email-policy'],
    ['POST', '/emails'],
    ['GET', '/sync/diff'],
    ['POST', '/sync/apply'],
    ['GET', '/sync/snapshot'],
    ['POST', '/import'],
    ['GET', '/submissions'],
    ['PATCH', `/submissions/${ID}`],
    ['GET', '/storage'],
    ['GET', '/storage-analytics'],
    ['GET', '/delivery'],
    ['POST', '/manage-decision'],
    ['POST', '/webgl-packages/upload-url'],
  ])('refuses the administrative operation %s %s', (method, path) => {
    expect(isOp(method, path)).toBe(false);
  });

  it('admits only the workspace the caller authorizes', () => {
    expect(isWikiSiteOperation(req('GET', '/entries'), OTHER_WS)).toBe(false);
    expect(
      isWikiSiteOperation(
        new Request(`${origin}/${OTHER_WS}/external-projects/entries`),
        WS
      )
    ).toBe(false);
    expect(
      isWikiSiteOperation(
        new Request(`${origin}/personal/external-projects/entries`),
        'personal'
      )
    ).toBe(true);
  });

  it('refuses routes outside workspace external projects', () => {
    expect(
      isWikiSiteOperation(
        new Request('https://tuturuuu.com/api/v1/admin/external-projects'),
        WS
      )
    ).toBe(false);
    expect(
      isWikiSiteOperation(new Request(`${origin}/${WS}/wiki/spaces`), WS)
    ).toBe(false);
  });
});

describe('verifyWorkspaceExternalProjectSession', () => {
  it('keeps CMS and CLI sessions without consulting the Wiki audience', () => {
    const cms = { ok: true, claims: { sub: 'user', target_app: 'cms' } };
    mocks.cmsOrCli.mockReturnValue(cms);
    expect(
      verifyWorkspaceExternalProjectSession(req('POST', '/setup'), WS)
    ).toBe(cms);
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('verifies a Wiki session only for site operations', () => {
    expect(
      verifyWorkspaceExternalProjectSession(req('PATCH', `/entries/${ID}`), WS)
    ).toBe(wiki);
    expect(mocks.verify).toHaveBeenCalledWith(expect.any(Request), {
      targetApp: 'wiki',
    });
  });

  it('never verifies a Wiki session for other operations or workspaces', () => {
    expect(
      verifyWorkspaceExternalProjectSession(req('POST', '/members/invite'), WS)
    ).toBe(denied);
    expect(
      verifyWorkspaceExternalProjectSession(req('GET', '/entries'), OTHER_WS)
    ).toBe(denied);
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('returns the Wiki verification failure as a denial', () => {
    mocks.verify.mockReturnValue(denied);
    expect(
      verifyWorkspaceExternalProjectSession(req('GET', '/entries'), WS).ok
    ).toBe(false);
  });
});
