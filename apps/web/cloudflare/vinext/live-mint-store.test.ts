import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseAbuseGuardFamilies } from '@tuturuuu/utils/abuse-guard/select';
import { describe, expect, it, vi } from 'vitest';
import { appRouteEntries, DEFAULT_APP_DIR } from '../opennext/prune';
import { loadVinextFamilies, planVinextPrune } from './prune';

// Vinext Workers alias the Redis client to a stub, so the abuse-guard `live`
// family is the only Live mint store they can reach. Every Worker serving a
// route that reserves a mint must assign it, or each paid mint answers 503.
const mintRoutes = appRouteEntries(DEFAULT_APP_DIR).filter((rel) =>
  readFileSync(path.join(DEFAULT_APP_DIR, 'src/app', rel), 'utf8').includes(
    'reserveLiveMint'
  )
);

async function abuseGuardFamilies(family: string) {
  vi.resetModules();
  vi.stubEnv('WEB_VINEXT_FAMILY', family);
  try {
    const { default: config } = await import('../../cloudflare.config');
    const binding = (
      config.worker as { env: Record<string, { value?: string } | false> }
    ).env.ABUSE_GUARD_FAMILIES;
    return parseAbuseGuardFamilies(binding ? binding.value : undefined);
  } finally {
    vi.unstubAllEnvs();
  }
}

describe('Live mint store assignment', () => {
  it('finds both Live token routes', () => {
    expect(mintRoutes.sort()).toEqual([
      'api/v1/assistant/live/token/route.ts',
      'api/v1/live/token/route.ts',
    ]);
  });

  it('assigns the live family on every Worker that serves a mint route', async () => {
    const families = new Set(['']);
    for (const family of loadVinextFamilies().config.families) {
      if (!family.enabled) continue;
      const { keep } = planVinextPrune(family.id);
      if (mintRoutes.some((route) => keep.includes(route))) {
        families.add(family.id);
      }
    }
    expect(families).toContain('api-core');

    for (const family of families) {
      expect(
        (await abuseGuardFamilies(family)).has('live'),
        family || 'unsplit'
      ).toBe(true);
    }
  });

  it('keeps the live family off Workers without a mint route', async () => {
    for (const family of loadVinextFamilies().config.families) {
      if (!family.enabled) continue;
      const { keep } = planVinextPrune(family.id);
      if (mintRoutes.some((route) => keep.includes(route))) continue;
      expect((await abuseGuardFamilies(family.id)).has('live'), family.id).toBe(
        false
      );
    }
  });
});
