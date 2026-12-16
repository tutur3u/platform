import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { ParticipantTile } from './participant-tile';

const participant = {
  userId: 'peer',
  displayName: 'Peer',
  media: { audioEnabled: true, videoEnabled: false, screenEnabled: false },
} as MeetRealtimePresence;
function renderTile(props: ComponentProps<typeof ParticipantTile>) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ParticipantTile {...props} />
    </NextIntlClientProvider>
  );
}
describe('participant media markup', () => {
  it('never plays audio itself, so the call pipeline is the only player', () => {
    const html = renderTile({ participant, resumePlaybackLabel: 'Play audio' });
    expect(html).toContain('<video');
    expect(html).not.toContain('<audio');
    expect(html.match(/<video[^>]*>/u)?.[0]).toContain('muted');
    expect(html.match(/<video[^>]*>/u)?.[0]).not.toContain('hidden');
  });
  it('mutes the local preview to prevent feedback', () => {
    expect(
      renderTile({
        participant,
        isSelf: true,
        resumePlaybackLabel: 'Play audio',
      })
    ).toContain('muted=""');
  });
  it('fits camera and shared screens without cropping', () => {
    for (const kind of ['camera', 'screen'] as const) {
      const html = renderTile({
        participant,
        kind,
        focused: true,
        resumePlaybackLabel: 'Play audio',
      });
      expect(html).toContain('object-contain');
      expect(html.match(/<video[^>]*>/u)?.[0]).not.toContain('object-cover');
    }
  });
});

it('leaves screen audio to the call pipeline and exposes host mute only on remote cameras', () => {
  const common = {
    participant,
    resumePlaybackLabel: 'Play audio',
    onMute: () => undefined,
  };
  expect(renderTile({ ...common, kind: 'screen' })).not.toContain('<audio');
  expect(renderTile(common)).toContain('Mute Peer');
  expect(renderTile({ ...common, isSelf: true })).not.toContain('Mute Peer');
  expect(renderTile({ ...common, kind: 'screen' })).not.toContain('Mute Peer');
});

it('does not duplicate the mute icon with a disabled host action', () => {
  expect(
    renderTile({
      participant: {
        ...participant,
        media: { ...participant.media, audioEnabled: false },
      },
      resumePlaybackLabel: 'Play audio',
      onMute: () => undefined,
    })
  ).not.toContain('Mute Peer');
});

it('shows a muted badge when a camera has audio off', () => {
  const html = renderTile({
    participant: {
      ...participant,
      media: { ...participant.media, audioEnabled: false },
    },
    isSelf: true,
    resumePlaybackLabel: 'Play audio',
  });
  expect(html).toContain('aria-label="Muted"');
});

it('hides mute and receive badges in a presence-only room', () => {
  const quiet = {
    ...participant,
    media: { ...participant.media, audioEnabled: false, videoEnabled: true },
  };
  const present = renderTile({
    participant: quiet,
    presenceOnly: true,
    handRaised: true,
    resumePlaybackLabel: 'Play audio',
  });
  expect(present).not.toContain('aria-label="Muted"');
  expect(present).not.toContain('Waiting for media');
  expect(present).not.toContain('Receiving video');
  expect(present).toContain('Peer');
  expect(present).toContain('Hand raised');
  const media = renderTile({
    participant: quiet,
    resumePlaybackLabel: 'Play audio',
  });
  expect(media).toContain('aria-label="Muted"');
  expect(media).toContain('Waiting for media');
});

it('uses theme-aware name bar colors on avatar tiles', () => {
  const html = renderTile({ participant, resumePlaybackLabel: 'Play audio' });
  expect(html).toContain('from-background/90');
  expect(html).toContain('text-foreground');
  expect(html).not.toContain('from-media-scrim');
});

it('uses letters for stage avatar initials even when the name contains punctuation and digits', () => {
  const html = renderTile({
    participant: { ...participant, displayName: '[QA] meet-g5-live 1' },
    resumePlaybackLabel: 'Play audio',
  });
  expect(html).toMatch(/data-slot="avatar-fallback"[^>]*>QM<\/span>/u);
});

it('keeps the self marker beside a long name that stays on one line', () => {
  const longName = 'Alexandria Montgomery-Featherstonehaugh the Third';
  const html = renderTile({
    participant: { ...participant, displayName: longName },
    isSelf: true,
    resumePlaybackLabel: 'Play audio',
  });
  expect(html).toContain(longName);
  expect(html).toContain('· You');
  expect(html).toContain('truncate text-sm');
  expect(html).not.toContain('line-clamp');
});

it('keeps the avatar above the name row so a long name cannot overlap it', () => {
  const html = renderTile({
    participant: {
      ...participant,
      displayName: 'Alexandria Montgomery-Featherstonehaugh the Third',
    },
    resumePlaybackLabel: 'Play audio',
  });
  expect(html).toContain('bottom-9');
  expect(html).toContain('[container-type:size]');
  expect(html).toContain('clamp(min(2rem,100cqh),calc(100cqh-0.5rem),5rem)');
  // The tile already carries the muted layer; a second one draws a seam.
  expect(html).not.toContain('top-0 grid place-items-center bg-muted/40');
  expect(html).not.toContain('absolute inset-0 grid size-full');
});

it('reserves top clearance for the avatar inside an activity rail on any viewport', () => {
  const html = renderTile({
    participant: { ...participant, displayName: '[QA] meet-toolbar 1' },
    resumePlaybackLabel: 'Play audio',
  });
  // Tiles carry no activity-name chip; the rail already shows the activity.
  expect(html).not.toContain('data-participant-activity');
  expect(html).toContain('in-data-[activity-video-rail]:top-9');
  expect(html).not.toContain('md:landscape:top-9');
});
