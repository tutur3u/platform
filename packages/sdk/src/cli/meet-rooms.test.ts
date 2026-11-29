import { expect, it } from 'vitest';
import { parseMeetRoomsCommand } from './meet-rooms';

const wsId = '8ea00000-0000-4000-8000-000000000003';

it('preserves the EduFest alias and uses the admin endpoint for ensure dry-run', () => {
  expect(
    parseMeetRoomsCommand([
      'rooms',
      'create',
      'edufest-2026-workshop-4',
      '--workspace',
      wsId,
      '--title',
      'EduFest 2026 — Workshop 4',
      '--host-ids',
      '8ea00000-0000-4000-8000-000000000001',
      '--access',
      'signed_in',
      '--short-slug',
      'edufest-meet',
      '--short-link-mode',
      'ensure',
      '--dry-run',
      '--json',
    ])
  ).toMatchObject({
    method: 'POST',
    path: '/api/v1/admin/meet/event-rooms',
    query: { dryRun: '1' },
    json: true,
    body: {
      wsId,
      shortSlug: 'edufest-meet',
      accessMode: 'signed_in',
      shortLinkMode: 'ensure',
    },
  });
});

it('requires --workspace even when settings contains a workspace UUID', () => {
  expect(() =>
    parseMeetRoomsCommand([
      'rooms',
      'create',
      'my-room',
      '--title',
      'My room',
      '--host-ids',
      '8ea00000-0000-4000-8000-000000000001',
      '--settings',
      JSON.stringify({ wsId }),
    ])
  ).toThrow('--workspace');
});

it('does not send an empty update or allow slug changes', () => {
  expect(() => parseMeetRoomsCommand(['rooms', 'update', 'my-room'])).toThrow();
  expect(() =>
    parseMeetRoomsCommand([
      'rooms',
      'update',
      'my-room',
      '--settings',
      '{"slug":"new-room"}',
    ])
  ).toThrow();
});
