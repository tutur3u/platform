// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import type { MeetRoomController } from '../lib/room-controller';
import { CallStage, type CallLayout } from './call-stage';

vi.mock('./participant-tile', () => ({
  ParticipantTile: ({
    focusKey,
    className,
  }: {
    focusKey: string;
    className: string;
  }) => <div data-testid={focusKey} className={className} />,
}));

afterEach(cleanup);

const stage = messages.meet.call.stage_layout;
const hidden = /(^|\s)hidden(\s|$)/;

const room = (sharing: boolean, peerSharing = false) =>
  ({
    remoteMedia: {},
    state: {
      ...INITIAL_CALL_STATE,
      participants: {
        presenter: {
          userId: 'presenter',
          displayName: 'QA Presenter',
          media: {
            audioEnabled: false,
            videoEnabled: true,
            screenEnabled: sharing,
          },
        },
        peer: {
          userId: 'peer',
          displayName: 'QA Peer',
          media: {
            audioEnabled: false,
            videoEnabled: true,
            screenEnabled: peerSharing,
          },
        },
      },
    },
  }) as unknown as MeetRoomController;

const view = (
  sharing: boolean,
  layout: CallLayout = 'auto',
  activityRail = false,
  peerSharing = false
) => (
  <NextIntlClientProvider locale="en" messages={messages}>
    <CallStage
      room={room(sharing, peerSharing)}
      layout={layout}
      activityRail={activityRail}
      focus={null}
      onFocus={vi.fn()}
      onChat={vi.fn()}
    />
  </NextIntlClientProvider>
);

it('hides and shows the people column beside a screen share', () => {
  const { container, rerender } = render(view(true));
  const header = container.querySelector('[data-slot="people-rail-header"]');
  expect(header?.className).toContain('col-start-3');
  expect(header?.textContent).toContain('2 people');
  expect(container.querySelector('[data-slot="stage-people-bar"]')).toBeNull();
  expect(screen.getByTestId('peer:camera').className).not.toMatch(hidden);

  fireEvent.click(screen.getByRole('button', { name: stage.people_hide }));
  expect(screen.getByTestId('peer:camera').className).toMatch(hidden);
  expect(screen.getByTestId('presenter:screen').className).not.toMatch(hidden);
  expect(
    screen.queryByRole('separator', { name: 'Resize spotlight and filmstrip' })
  ).toBeNull();
  expect(
    container.querySelector('[data-slot="people-rail-header"]')
  ).toBeNull();

  // The choice holds while the same share stays on stage.
  rerender(view(true));
  expect(screen.getByTestId('peer:camera').className).toMatch(hidden);

  fireEvent.click(screen.getByRole('button', { name: 'Show people (2)' }));
  expect(screen.getByTestId('peer:camera').className).not.toMatch(hidden);
  expect(
    screen.getByRole('separator', { name: 'Resize spotlight and filmstrip' })
  ).toBeDefined();
});

it('returns to the shown column once the share ends', () => {
  const { rerender } = render(view(true));
  fireEvent.click(screen.getByRole('button', { name: stage.people_hide }));
  rerender(view(false));
  expect(screen.queryByRole('button', { name: 'Show people (2)' })).toBeNull();
  rerender(view(true));
  expect(screen.getByTestId('peer:camera').className).not.toMatch(hidden);
  expect(screen.getByRole('button', { name: stage.people_hide })).toBeDefined();
});

it('leaves the toggle to other layouts and the activity rail', () => {
  render(view(true, 'spotlight'));
  expect(screen.queryByRole('button', { name: stage.people_hide })).toBeNull();
  cleanup();
  // Beside open activities the activity layout owns the column toggle.
  render(view(true, 'auto', true));
  expect(screen.queryByRole('button', { name: stage.people_hide })).toBeNull();
});

it('forgets the choice once that share leaves the stage, even with another share on', () => {
  const both = (presenter: boolean) => view(presenter, 'auto', false, true);
  const { rerender } = render(view(true));
  fireEvent.click(screen.getByRole('button', { name: stage.people_hide }));
  // A second share starts while the hidden one stays on stage.
  rerender(both(true));
  expect(screen.getByTestId('peer:camera').className).toMatch(hidden);
  // The hidden share ends, so the other share takes the stage, shown.
  rerender(both(false));
  expect(screen.getByRole('button', { name: stage.people_hide })).toBeDefined();
  // The same person sharing again starts with the column shown.
  rerender(both(true));
  expect(screen.getByTestId('presenter:screen').className).not.toMatch(hidden);
  expect(screen.getByTestId('peer:camera').className).not.toMatch(hidden);
  expect(screen.getByRole('button', { name: stage.people_hide })).toBeDefined();
});
