import { expect, it } from 'vitest';
import {
  WORLDS_APEX_ORIGIN,
  WORLDS_BASE_PATH,
  WORLDS_CALLBACK_PATH,
  WORLDS_LOGIN_PATH,
  WORLDS_LOGOUT_PATH,
  worldsLabsRedirect,
} from '../mount.ts';
import { ROOM_SOCKET_PATH } from '../multiplayer/room-protocol.ts';

it('keeps auth and room endpoints on the Worlds mount', () => {
  expect(WORLDS_APEX_ORIGIN).toBe('https://tuturuuu.com');
  expect(WORLDS_BASE_PATH).toBe('/worlds');
  expect([
    WORLDS_LOGIN_PATH,
    WORLDS_CALLBACK_PATH,
    WORLDS_LOGOUT_PATH,
    ROOM_SOCKET_PATH,
  ]).toEqual([
    '/worlds/login',
    '/worlds/verify-token',
    '/worlds/logout',
    '/worlds/api/room',
  ]);
});

it.each([
  ['/worlds/hive', '/worlds/labs'],
  ['/worlds/hive/', '/worlds/labs/'],
  ['/worlds/hive/research/session-1', '/worlds/labs/research/session-1'],
])('redirects the legacy subtree %s', (path, destination) => {
  expect(worldsLabsRedirect(path)).toBe(destination);
});

it.each([
  '/worlds/hives',
  '/worlds/Hive',
  '/worlds/labs',
  '/hive',
  '//worlds/hive',
  '/worlds/hive%2Froom',
])('leaves unrelated pathname %s to the router', (path) =>
  expect(worldsLabsRedirect(path)).toBeUndefined()
);
