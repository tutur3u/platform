import { expect, it } from 'vitest';
import { instantLobbyIdentity } from './instant-lobby-identity';

it('shows the saved display name and an https avatar', () => {
  expect(
    instantLobbyIdentity({
      profile: {
        display_name: '  Minh Anh ',
        full_name: 'Nguyen Minh Anh',
        avatar_url: 'https://cdn.example/a.png',
      },
      profileRead: true,
    })
  ).toEqual({
    displayName: 'Minh Anh',
    avatarUrl: 'https://cdn.example/a.png',
  });
  expect(
    instantLobbyIdentity({
      profile: {
        display_name: 'Minh Anh',
        avatar_url: 'http://cdn.example/a.png',
      },
      profileRead: true,
    })?.avatarUrl
  ).toBeUndefined();
});

it.each([
  ['no profile', null],
  ['no display name', { full_name: 'Nguyen Minh Anh', email: 'a@example.com' }],
  ['a blank display name', { display_name: '   ', full_name: 'Minh Anh' }],
])(
  'opens the room directly for %s, where the room asks for the name first',
  (_case, profile) => {
    expect(
      instantLobbyIdentity({ profile, profileRead: true })
    ).toBeUndefined();
  }
);

it('opens the room directly when only a session fallback names the user', () => {
  // The profile read failed, so the name is unconfirmed account metadata.
  expect(
    instantLobbyIdentity({
      profile: { display_name: 'Metadata name' },
      profileRead: false,
    })
  ).toBeUndefined();
});
