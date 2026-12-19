import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Contacts workspace layout', () => {
  it('repairs the satellite actor profile link for every joined workspace route', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/app/[locale]/[wsId]/layout.tsx'),
      'utf8'
    );

    expect(source).toMatch(
      /import \{[^}]*getContactsWorkspaceAccess[^}]*\} from '@\/lib\/workspace';/u
    );
    expect(source).toMatch(
      /if \(!workspace\.joined\) redirect\('\/dashboard'\);[\s\S]*getContactsWorkspaceAccess\(workspace\.id\)/u
    );
  });

  it('resolves EASY parent portal navigation visibility from workspace enablement and staff permissions', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/app/[locale]/[wsId]/layout.tsx'),
      'utf8'
    );

    expect(source).toMatch(
      /import \{[^}]*isEasyParentPortalEnabledForWorkspace[^}]*\} from '@\/lib\/parent-portal-access';/u
    );
    expect(source).toMatch(
      /parentPortalEnabled[\s\S]*getNavigationLinks\(\{[\s\S]*parentPortalEnabled/u
    );
  });
});
