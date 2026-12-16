import { expect, it } from 'vitest';
import {
  MEET_SETTINGS_GROUPS,
  type MeetSettingsPlace,
  resolveMeetSettingsTab,
} from './pages';

const PLACES: MeetSettingsPlace[] = [
  'workspace',
  'meeting',
  'waiting',
  'call',
  'ended',
];
const opening = (
  place: MeetSettingsPlace,
  over: Partial<Parameters<typeof resolveMeetSettingsTab>[1]> = {}
) => ({ place, manager: false, host: false, signedIn: true, ...over });

it('opens every page by its own id from anywhere', () => {
  for (const place of PLACES)
    for (const page of MEET_SETTINGS_GROUPS.flatMap(({ pages }) => pages))
      expect(resolveMeetSettingsTab(page, opening(place)).tab).toBe(page);
});

it.each([
  ['media', 'devices'],
  ['public', 'joining'],
  ['sidebar', 'appearance'],
  ['connection', 'connection'],
  ['permissions', 'permissions'],
  ['activities', 'activities'],
  ['chat', 'chat'],
  ['notes', 'notes'],
  ['insights', 'insights'],
  ['profile', 'profile'],
])('keeps the %s link working', (link, page) => {
  for (const place of PLACES)
    expect(resolveMeetSettingsTab(link, opening(place)).tab).toBe(page);
});

it("opens the room's Mira from a room and the person's own elsewhere", () => {
  for (const place of ['waiting', 'call', 'ended'] as const)
    expect(resolveMeetSettingsTab('mira', opening(place)).tab).toBe(
      'room_mira'
    );
  for (const place of ['workspace', 'meeting'] as const)
    expect(resolveMeetSettingsTab('mira', opening(place)).tab).toBe('my_mira');
});

it('opens new-meeting defaults from their link, whatever the place', () => {
  for (const place of PLACES)
    expect(resolveMeetSettingsTab('meet_defaults', opening(place))).toEqual({
      tab: 'joining',
      scope: 'workspace',
    });
});

it.each([
  ['workspace', { manager: true }, 'joining', 'workspace'],
  ['workspace', {}, 'profile', 'workspace'],
  ['meeting', {}, 'joining', 'meeting'],
  ['waiting', {}, 'devices', 'meeting'],
  ['call', { host: true }, 'devices', 'meeting'],
  ['ended', { host: true }, 'notes', 'meeting'],
  ['ended', {}, 'chat', 'meeting'],
] as const)('starts %s %o on %s for %s', (place, over, tab, scope) => {
  for (const unknown of [null, undefined, '', 'nonsense'])
    expect(resolveMeetSettingsTab(unknown, opening(place, over))).toEqual({
      tab,
      scope,
    });
});

it('opens account pages only for people with an account', () => {
  expect(resolveMeetSettingsTab('security', opening('call')).tab).toBe(
    'security'
  );
  expect(
    resolveMeetSettingsTab('security', opening('call', { signedIn: false })).tab
  ).toBe('devices');
});
