import {
  MEET_ASSISTANT_USER_ID,
  type CloudflareSfuTrack,
  type MeetRealtimeRoomTrack,
} from '@tuturuuu/realtime/meet';
import { expect, it } from 'vitest';
import { listenRemotePlayback, type RemoteTrackOwner } from './remote-playback';
import type { RemoteMedia } from './remote-streams';
import {
  applySubscribeResponse,
  pruneObsoleteReceivers,
} from './subscribe-response';

const pending: CloudflareSfuTrack[] = [
  { location: 'remote', sessionId: 'new', trackName: 'peer-video' },
];
const live = {
  'new:peer-video': { ...pending[0], userId: 'peer', kind: 'video' },
} as Record<string, MeetRealtimeRoomTrack>;
it('does not bind rejected tracks even if the SFU response contains a mid', () => {
  const owners = new Map<string, RemoteTrackOwner>();
  applySubscribeResponse(
    {
      tracks: [
        { mid: '1', trackName: 'peer-video', errorCode: 'trackNotFound' },
      ],
    },
    pending,
    live,
    owners
  );
  expect(owners.size).toBe(0);
  applySubscribeResponse(
    { tracks: [{ mid: '1', trackName: 'peer-video' }] },
    pending,
    live,
    owners
  );
  expect(owners.get('1')?.subscriptionKey).toBe('new:peer-video');
});
it('ignores a response after its publisher was replaced during negotiation', () => {
  const owners = new Map<string, RemoteTrackOwner>();
  applySubscribeResponse(
    { tracks: [{ mid: '1', trackName: 'peer-video' }] },
    pending,
    {},
    owners
  );
  expect(owners.size).toBe(0);
});
it('rejects failed or incomplete negotiations for retry', () => {
  expect(() =>
    applySubscribeResponse({ errorCode: 'failed' }, pending, live, new Map())
  ).toThrow();
  expect(() =>
    applySubscribeResponse(
      { requiresImmediateRenegotiation: true },
      pending,
      live,
      new Map()
    )
  ).toThrow();
});
it('prevents delayed events from an obsolete receiver replacing current video', () => {
  const owner = {
    userId: 'peer',
    kind: 'video' as const,
    subscriptionKey: 'old:peer-video',
  };
  const owners = new Map([['0', owner]]);
  const subscribed = new Set(['old:peer-video']);
  const replacement = new EventTarget() as MediaStreamTrack;
  let media: RemoteMedia = { peer: { video: replacement } };
  const setMedia = (update: (current: RemoteMedia) => RemoteMedia) => {
    media = update(media);
  };
  const pc = Object.assign(new EventTarget(), {
    signalingState: 'stable',
  }) as unknown as RTCPeerConnection;
  listenRemotePlayback(pc, owners, subscribed, () => true, setMedia);
  pruneObsoleteReceivers(live, owners, subscribed, setMedia);
  pc.dispatchEvent(
    Object.assign(new Event('track'), {
      track: new EventTarget(),
      transceiver: { mid: '0' },
    })
  );
  expect(media.peer?.video).toBe(replacement);
  expect(subscribed.size).toBe(0);
});

it('rejects a track name claiming another participant identity', () => {
  const owners = new Map<string, RemoteTrackOwner>();
  applySubscribeResponse(
    { tracks: [{ mid: '1', trackName: 'peer-video' }] },
    pending,
    { 'new:peer-video': { ...live['new:peer-video']!, userId: 'different' } },
    owners
  );
  expect(owners.size).toBe(0);
});

it('clears an existing receiver and playback when its mid is rejected', () => {
  const track = new EventTarget() as MediaStreamTrack;
  const owner: RemoteTrackOwner = {
    userId: 'peer',
    kind: 'video',
    subscriptionKey: 'old:peer-video',
    track,
  };
  const owners = new Map([['1', owner]]);
  const subscribed = new Set([owner.subscriptionKey]);
  let media: RemoteMedia = { peer: { video: track } };
  applySubscribeResponse(
    {
      tracks: [
        { mid: '1', trackName: 'peer-video', errorCode: 'trackNotFound' },
      ],
    },
    pending,
    live,
    owners,
    subscribed,
    (update) => {
      media = update(media);
    }
  );
  expect(owners.size).toBe(0);
  expect(subscribed.size).toBe(0);
  expect(media).toEqual({});
});

it('binds Mira room-voice audio publications to MEET_ASSISTANT_USER_ID while rejecting spoofed mira track names', () => {
  const miraPending: CloudflareSfuTrack[] = [
    {
      location: 'remote',
      sessionId: 'mira-sfu',
      trackName: 'mira-5e5217de-9bb3-4e20-8d99-526ad3e7e34a-audio',
    },
  ];
  const miraLive = {
    'mira-sfu:mira-5e5217de-9bb3-4e20-8d99-526ad3e7e34a-audio': {
      ...miraPending[0],
      userId: MEET_ASSISTANT_USER_ID,
      kind: 'audio',
    },
  } as Record<string, MeetRealtimeRoomTrack>;
  const owners = new Map<string, RemoteTrackOwner>();
  applySubscribeResponse(
    {
      tracks: [
        {
          mid: '2',
          trackName: 'mira-5e5217de-9bb3-4e20-8d99-526ad3e7e34a-audio',
        },
      ],
    },
    miraPending,
    miraLive,
    owners
  );
  expect(owners.get('2')).toEqual({
    userId: MEET_ASSISTANT_USER_ID,
    kind: 'audio',
    subscriptionKey: 'mira-sfu:mira-5e5217de-9bb3-4e20-8d99-526ad3e7e34a-audio',
  });

  // A human publisher cannot spoof a mira-* track name.
  const spoofOwners = new Map<string, RemoteTrackOwner>();
  applySubscribeResponse(
    {
      tracks: [
        {
          mid: '3',
          trackName: 'mira-5e5217de-9bb3-4e20-8d99-526ad3e7e34a-audio',
        },
      ],
    },
    miraPending,
    {
      'mira-sfu:mira-5e5217de-9bb3-4e20-8d99-526ad3e7e34a-audio': {
        ...miraPending[0],
        userId: 'other-human',
        kind: 'audio',
      },
    } as Record<string, MeetRealtimeRoomTrack>,
    spoofOwners
  );
  expect(spoofOwners.size).toBe(0);
});
