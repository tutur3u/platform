import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const miraDashboardClientSource = readFileSync(
  join(
    process.cwd(),
    'src/app/[locale]/(dashboard)/[wsId]/(dashboard)/components/mira-dashboard-client.tsx'
  ),
  {
    encoding: 'utf8',
  }
);
const miraDashboardClientImplSource = readFileSync(
  join(
    process.cwd(),
    'src/app/[locale]/(dashboard)/[wsId]/(dashboard)/components/mira-dashboard-client-impl.tsx'
  ),
  {
    encoding: 'utf8',
  }
);
const miraDashboardClientRuntimeSource = miraDashboardClientSource.replace(
  /^\s*import\s+type\b[\s\S]*?\sfrom\s+['"][^'"]+['"];?/gmu,
  ''
);
const miraDashboardClientImplRuntimeSource =
  miraDashboardClientImplSource.replace(
    /^\s*import\s+type\b[\s\S]*?\sfrom\s+['"][^'"]+['"];?/gmu,
    ''
  );
const miraVoiceModeSwitcherSource = readFileSync(
  join(
    process.cwd(),
    'src/app/[locale]/(dashboard)/[wsId]/(dashboard)/components/mira-voice-mode-switcher.tsx'
  ),
  { encoding: 'utf8' }
);
const dashboardComponents = join(
  process.cwd(),
  'src/app/[locale]/(dashboard)/[wsId]/(dashboard)/components'
);

function staticImportPattern(modulePath: string) {
  const escapedModulePath = modulePath.replace(
    /[.*+?^${}()|[\]\\]/gu,
    String.raw`\$&`
  );

  return new RegExp(
    String.raw`^\s*import\s+(?!type\b)[\s\S]*?\sfrom\s+['"]${escapedModulePath}['"];`,
    'mu'
  );
}

describe('[wsId] Mira dashboard client compile graph', () => {
  it('keeps the route-level Mira client as a thin post-hydration wrapper', () => {
    for (const modulePath of [
      '@tuturuuu/utils/format',
      'next/dynamic',
      '../hooks/use-mira-soul',
      './mira-dashboard-client-impl',
      './mira-chat-panel',
      './mira-workspace-context-selector',
    ] as const) {
      expect(miraDashboardClientRuntimeSource).not.toMatch(
        staticImportPattern(modulePath)
      );
    }

    expect(miraDashboardClientSource).toContain(
      "import('./mira-dashboard-client-impl')"
    );
    expect(miraDashboardClientSource).toContain(
      'useMiraDashboardClientImplComponent'
    );
  });

  it('keeps workspace selector dependencies behind a dynamic split point', () => {
    for (const modulePath of [
      '@tanstack/react-query',
      '@tuturuuu/icons/lucide',
      '@tuturuuu/ui/button',
      '@tuturuuu/ui/command',
      '@tuturuuu/ui/popover',
      '@tuturuuu/utils/constants',
      'next-intl',
      '../../workspace-list-actions',
      './mira-chat-panel',
      './mira-chat-constants',
    ] as const) {
      expect(miraDashboardClientImplRuntimeSource).not.toMatch(
        staticImportPattern(modulePath)
      );
    }

    expect(miraDashboardClientImplSource).toMatch(
      /import\(["']\.\/mira-workspace-context-selector["']\)/u
    );
  });

  it('loads the chat panel after hydration instead of preloading it through next/dynamic', () => {
    expect(miraDashboardClientImplSource).not.toContain(
      "dynamic(() => import('./mira-chat-panel')"
    );
    expect(miraDashboardClientImplSource).toMatch(
      /import\(["']\.\/mira-chat-panel["']\)/u
    );
    expect(miraDashboardClientImplSource).toContain(
      'useMiraChatPanelComponent'
    );
  });

  it('keeps the rich voice client behind the composer-triggered split point', () => {
    expect(miraVoiceModeSwitcherSource).not.toMatch(
      staticImportPattern('../assistant/assistant-client')
    );
    expect(miraVoiceModeSwitcherSource).toContain(
      "import('../assistant/assistant-client')"
    );
  });

  it('keeps rich messages and artifact panels out of the empty dashboard graph', () => {
    const panel = readFileSync(
      join(dashboardComponents, 'mira-chat-panel.tsx'),
      'utf8'
    );
    for (const modulePath of [
      './mira-chat-conversation',
      './mira-rich-conversation',
      '@/components/json-render/dashboard-registry',
    ]) {
      expect(panel).not.toMatch(staticImportPattern(modulePath));
    }
    expect(panel).toContain("import('./mira-rich-conversation')");

    const layout = readFileSync(
      join(dashboardComponents, 'mira-workspace-layout.tsx'),
      'utf8'
    );
    expect(layout).not.toMatch(staticImportPattern('./mira-artifact-panel'));
    expect(layout).toContain("import('./mira-artifact-panel')");
  });
});
