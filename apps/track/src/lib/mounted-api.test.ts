import { APP_BASE_GLOBAL } from '@tuturuuu/start-bridge/app-url';
import { afterEach, describe, expect, it } from 'vitest';
import { appApiPath } from './mounted-api';

describe('track mounted API paths', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>)[APP_BASE_GLOBAL];
  });

  it('keeps paths unchanged at the subdomain root', () => {
    (globalThis as Record<string, unknown>)[APP_BASE_GLOBAL] = '';
    expect(
      appApiPath(
        '/api/v1/workspaces/ws-1/time-tracking/stats/summary?daysBack=365'
      )
    ).toBe('/api/v1/workspaces/ws-1/time-tracking/stats/summary?daysBack=365');
    expect(appApiPath('/api/time-tracking/export?format=csv')).toBe(
      '/api/time-tracking/export?format=csv'
    );
  });

  it('prefixes track-owned API endpoints when mounted under /track', () => {
    (globalThis as Record<string, unknown>)[APP_BASE_GLOBAL] = '/track';
    expect(
      appApiPath(
        '/api/v1/workspaces/ws-1/time-tracking/stats/summary?daysBack=365'
      )
    ).toBe(
      '/track/api/v1/workspaces/ws-1/time-tracking/stats/summary?daysBack=365'
    );
    expect(appApiPath('/api/time-tracking/export?format=csv')).toBe(
      '/track/api/time-tracking/export?format=csv'
    );
    expect(appApiPath('/api/v1/workspaces/ws-1/time-tracking/sessions')).toBe(
      '/track/api/v1/workspaces/ws-1/time-tracking/sessions'
    );
    expect(appApiPath('/api/build-info')).toBe('/track/api/build-info');
  });

  it('leaves web-owned API paths root-relative when mounted under /track', () => {
    (globalThis as Record<string, unknown>)[APP_BASE_GLOBAL] = '/track';
    expect(appApiPath('/api/v1/users/me/profile')).toBe(
      '/api/v1/users/me/profile'
    );
    expect(appApiPath('/api/v1/workspaces/ws-1/members')).toBe(
      '/api/v1/workspaces/ws-1/members'
    );
  });
});
