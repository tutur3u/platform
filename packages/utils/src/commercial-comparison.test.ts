import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMPARISON_FEATURES } from './commercial-comparison';

const INTERNAL_NON_COMMERCIAL_APP_DIRECTORIES = new Set([
  'research', // Staff and partner research workspace, not sold.
  'desktop', // Nightly Electron shell around the web apps, not a tier entitlement.
  'research-pipeline', // Internal service, not sold.
  'mount-acceptance-signer', // Internal receipt signer Worker, not sold.
  'lumen', // Free local research app without an account or paid tier.
  'easy-learning-center', // Partner Flutter parent app for EASY Learning Center, not a self-serve tier entitlement.
  'easy-learning-center-react-native', // Partner React Native parent app for EASY Learning Center, not a self-serve tier entitlement.
  'mobile-react-native', // The mobile product again; its rows use the mobile key.
]);

const appKeyByDirectory: Record<string, string> = Object.fromEntries(
  Object.entries(
    JSON.parse(
      readFileSync(
        resolve(__dirname, '../../../scripts/app-directories.json'),
        'utf8'
      )
    ) as Record<string, string>
  )
    .filter(([key]) => key !== '$comment')
    .map(([key, directory]) => [directory, key])
);

function unclassifiedAppDirectories(directories: readonly string[]) {
  const represented = new Set(COMPARISON_FEATURES.map((row) => row.app));
  return directories.filter((directory) => {
    if (INTERNAL_NON_COMMERCIAL_APP_DIRECTORIES.has(directory)) return false;
    // Rows use app keys; apps/admin holds the infrastructure key.
    const app =
      directory === 'web'
        ? 'platform'
        : (appKeyByDirectory[directory] ?? directory);
    return !represented.has(app);
  });
}

describe('commercial inventory coverage', () => {
  it('classifies every app directory and avoids duplicate feature identifiers', () => {
    const apps = readdirSync(resolve(__dirname, '../../../apps'), {
      withFileTypes: true,
    })
      .filter((item) => item.isDirectory() && !item.name.startsWith('.'))
      .map((item) => item.name);
    expect(unclassifiedAppDirectories(apps)).toEqual([]);
    expect(new Set(COMPARISON_FEATURES.map((row) => row.id)).size).toBe(
      COMPARISON_FEATURES.length
    );
  });
  it('reports an unknown directory even when an internal service is excluded', () => {
    const unknownDirectory = 'unknown-commercial-inventory-fixture';
    expect(
      unclassifiedAppDirectories(['web', 'research-pipeline', unknownDirectory])
    ).toEqual([unknownDirectory]);
  });
  it('keeps the public roadmap pending without selling a tier entitlement', () => {
    const roadmap = COMPARISON_FEATURES.filter((row) => row.app === 'roadmap');
    expect(roadmap).toHaveLength(1);
    expect(roadmap[0]?.values).toEqual([
      'pending',
      'pending',
      'pending',
      'pending',
    ]);
    expect(roadmap[0]?.gate).toBeUndefined();
    expect(roadmap[0]?.pending).toBe(true);
  });
  it('does not sell privileged internal services or promise public Meet access', () => {
    for (const row of COMPARISON_FEATURES.filter(
      (row) => row.category === 'internal'
    ))
      expect(row.values).toEqual([
        'internal',
        'internal',
        'internal',
        'internal',
      ]);
    for (const row of COMPARISON_FEATURES.filter((row) => row.app === 'meet'))
      expect(row.values).toEqual(['preview', 'preview', 'preview', 'preview']);
  });
});
