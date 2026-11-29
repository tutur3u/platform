import { describe, expect, it } from 'vitest';
import type { MediaDiagnostics } from '../../lib/media-diagnostics';
import { connectionQuality } from './connection-quality';

const peer = (state: string, roundTripMs: number | null = null) =>
  ({
    state,
    roundTripMs,
    streams: [],
    tracks: [],
    statsUnavailable: false,
  }) as unknown as MediaDiagnostics['publisher'];

const diagnostics = (
  signaling: string,
  publisher = peer('connected', 40),
  subscriber = peer('connected')
): MediaDiagnostics => ({
  signaling,
  attachedParticipants: 1,
  publisher,
  subscriber,
});

describe('connectionQuality', () => {
  it('waits for the first sample before judging', () => {
    expect(connectionQuality(null)).toBe('measuring');
  });

  it('reports signaling that is still opening or has dropped', () => {
    expect(connectionQuality(diagnostics('connecting'))).toBe('connecting');
    expect(connectionQuality(diagnostics('closed'))).toBe('offline');
  });

  it('treats a failed media peer as offline even with open signaling', () => {
    expect(connectionQuality(diagnostics('open', peer('failed', 40)))).toBe(
      'offline'
    );
  });

  it('grades the round trip, falling back to the receiving peer', () => {
    expect(connectionQuality(diagnostics('open'))).toBe('good');
    expect(
      connectionQuality(
        diagnostics('open', peer('not_started'), peer('connected', 200))
      )
    ).toBe('fair');
    expect(connectionQuality(diagnostics('open', peer('connected', 320)))).toBe(
      'poor'
    );
    expect(
      connectionQuality(diagnostics('open', peer('not_started'), peer('new')))
    ).toBe('connected');
  });
});
