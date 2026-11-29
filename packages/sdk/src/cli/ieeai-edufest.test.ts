import { expect, test, vi } from 'vitest';
import { readEdufestStats } from './ieeai-edufest';

const staff = { TTR_EDUFEST_OBS_TOKEN: 'fixture-token' };
const organiser = {
  TTR_EDUFEST_ADMIN_SESSION: 'fixture-session',
  TTR_EDUFEST_ADMIN_PROOF: 'fixture-proof',
};
const meta = { range: '3d', at: 300, since: 100, pii: false };
const traffic = { joins: 18, peak: 6 };
const fixtures = {
  live: { open: true, online: 3, rooms: 2, traffic, insightsEnabled: true },
  traffic,
  anomalies: {
    votes5m: 4,
    maxQrNetworkVotes5m: 2,
    moderation5m: null,
    saturatedRooms: 0,
    requests15m: 0,
    errorRate15m: null,
    alerts: {
      voteVelocity: false,
      networkCluster: false,
      moderationSurge: null,
      roomSaturation: false,
      errorRate: null,
    },
  },
};

test.each(Object.entries(fixtures))(
  'reads only allowlisted %s metrics',
  async (view, fixture) => {
    const transport = vi
      .fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockResolvedValue(
        Response.json({ ...meta, view, ...fixture, email: 'private' })
      );
    await expect(
      readEdufestStats([view, '--range', '3d'], 'usage', staff, transport)
    ).resolves.toEqual({
      source: 'edufest-showcase',
      ...meta,
      view,
      ...fixture,
    });
    expect(transport).toHaveBeenCalledExactlyOnceWith(
      `https://showcase.ieeai.net/edufest/api/obs/${view}?range=3d&pii=0`,
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        headers: { Authorization: 'Bearer fixture-token' },
      })
    );
  }
);

test('organiser name lookup emits only active signed-in display names', async () => {
  const transport = vi
    .fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockResolvedValue(
      Response.json({
        players: [
          {
            name: 'Fixture Attendee',
            signedIn: true,
            removed: false,
            sid: 'private',
            email: 'private',
          },
          { name: 'Guest', signedIn: false, removed: false },
          { name: 'Removed', signedIn: true, removed: true },
        ],
      })
    );
  await expect(
    readEdufestStats(['names'], 'usage', organiser, transport)
  ).resolves.toEqual({
    source: 'edufest-showcase',
    view: 'names',
    names: ['Fixture Attendee'],
  });
  expect(transport).toHaveBeenCalledExactlyOnceWith(
    'https://showcase.ieeai.net/edufest/api/hall/main/admin/players',
    expect.objectContaining({
      method: 'GET',
      redirect: 'error',
      headers: {
        Cookie: 'ef_admin=fixture-session; ef_admin_up=fixture-proof',
      },
    })
  );
});

test('rejects unsupported options and credentials before transport', async () => {
  const transport =
    vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  await expect(
    readEdufestStats(['names', '--range', '3d'], 'usage', organiser, transport)
  ).rejects.toThrow('usage');
  await expect(
    readEdufestStats(['traffic', '--range', 'today'], 'usage', staff, transport)
  ).rejects.toThrow('usage');
  await expect(
    readEdufestStats(['names'], 'usage', staff, transport)
  ).rejects.toThrow('organiser');
  expect(transport).not.toHaveBeenCalled();
});

test('reports read failure without retrying or printing upstream error details', async () => {
  const transport = vi
    .fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockResolvedValue(Response.json({ error: 'private' }, { status: 429 }));
  await expect(
    readEdufestStats(['live'], 'usage', staff, transport)
  ).resolves.toEqual({
    source: 'edufest-showcase',
    status: 'unavailable',
    httpStatus: 429,
  });
  expect(transport).toHaveBeenCalledTimes(1);
});

test('rejects mismatched or oversized telemetry responses', async () => {
  const transport = vi
    .fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(
      Response.json({ ...meta, view: 'live', ...fixtures.live })
    )
    .mockResolvedValueOnce(
      Response.json({
        ...meta,
        range: '24h',
        view: 'live',
        ...fixtures.live,
        padding: 'x'.repeat(32 * 1024),
      })
    );
  for (let i = 0; i < 2; i++) {
    await expect(
      readEdufestStats(['live'], 'usage', staff, transport)
    ).rejects.toThrow('Unable to read EduFest showcase stats.');
  }
});
