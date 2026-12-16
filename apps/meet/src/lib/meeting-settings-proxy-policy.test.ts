import { NextRequest } from 'next/server';
import { expect, it } from 'vitest';
import { meetingSettingsProxyPolicy as policy } from './meeting-settings-proxy-policy';

const id = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const request = (path: string, method = 'PATCH') =>
  new NextRequest(`https://meet.tuturuuu.com${path}`, { method });

it('covers reads and writes of one meeting’s settings only', () => {
  expect(policy.matches(request(`/api/meet-call/${id}/settings`))).toBe(true);
  expect(policy.matches(request(`/api/meet-call/${id}/settings`, 'GET'))).toBe(
    true
  );
  for (const path of [
    `/api/meet-call/${id}/ai-settings`,
    `/api/meet-call/${id}/settings/more`,
    `/api/meet-call/${id}/public-info`,
    '/api/meet-call/settings',
    '/api/meet-call/%E0%A4%A/settings',
    '/api/meet-call/%E0%A4%A/token',
  ])
    expect(policy.matches(request(path)), path).toBe(false);
});

it.each([
  `/api/meet-call/${id}/settings/`,
  `/api/meet-call//${id}/settings`,
  `/api//meet-call/${id}//settings`,
  `/api/meet-call/%35${id.slice(1)}/settings`,
])('covers %s, which the router may also accept', (path) => {
  expect(policy.matches(request(path))).toBe(true);
});

it('bounds reads and writes in every window', () => {
  for (const limits of [policy.rateLimits.get, policy.rateLimits.mutate])
    expect(limits.map(({ window }) => window)).toEqual([
      'minute',
      'hour',
      'day',
    ]);
  expect(policy.rateLimits.mutate[0]?.limit).toBeLessThanOrEqual(30);
});
