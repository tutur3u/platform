import { describe, expect, it } from 'vitest';
import { deploymentProfile, PRODUCTION_VARS } from './deployment-profile.mjs';

describe('track native deployment profile', () => {
  it('defaults to the staging Worker identity with noindex enabled', () => {
    expect(deploymentProfile()).toEqual({
      name: 'tuturuuu-track-vite-staging',
      vars: { TUTURUUU_NOINDEX: '1' },
    });
  });

  it('selects the production Worker identity with serving-compatible vars', () => {
    expect(deploymentProfile('production')).toEqual({
      name: 'tuturuuu-track',
      vars: { ...PRODUCTION_VARS },
    });
  });

  it('rejects unknown profile names', () => {
    expect(() => deploymentProfile('prod')).toThrow(
      /Unknown track native profile/
    );
  });
});
