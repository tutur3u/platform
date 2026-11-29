import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = existsSync(resolve(process.cwd(), 'packages/ui/package.json'))
  ? process.cwd()
  : resolve(process.cwd(), '../..');

type Mode = 'light' | 'dark';
type Palette = Record<string, string>;

const tokens = JSON.parse(
  readFileSync(resolve(repoRoot, 'packages/ui/src/sorbet-tokens.json'), 'utf8')
) as {
  color: Record<Mode, Palette>;
  hues: Record<
    string,
    Record<Mode, { fill: string; calm: string; ink: string }>
  >;
};

const theme = JSON.parse(
  readFileSync(resolve(repoRoot, '.t3/themes/tuturuuu-sorbet.json'), 'utf8')
) as {
  appearance: Mode;
  colors: Palette;
  variants: { light: Palette };
};

// T3 Code color role -> Sorbet token. Accent uses the blue ink (the focus ring
// hue) so checked controls read as on. Status roles draw ink on a calm surface,
// so their foreground stays readable in both appearances.
const ROLE_TOKENS: Record<string, (mode: Mode) => string | undefined> = {
  canvas: (m) => tokens.color[m].background,
  chrome: (m) => tokens.color[m].ground,
  sidebar: (m) => tokens.color[m].ground,
  surface: (m) => tokens.color[m].surface,
  text: (m) => tokens.color[m].foreground,
  textMuted: (m) => tokens.color[m]['muted-foreground'],
  border: (m) => tokens.color[m].border,
  input: (m) => tokens.color[m]['border-strong'],
  placeholder: (m) => tokens.color[m]['field-stroke'],
  focus: (m) => tokens.color[m].ring,
  accent: (m) => tokens.hues.blue![m].ink,
  error: (m) => tokens.hues.red![m].ink,
  errorForeground: (m) => tokens.hues.red![m].ink,
  errorSurface: (m) => tokens.hues.red![m].calm,
  warning: (m) => tokens.hues.orange![m].ink,
  warningForeground: (m) => tokens.hues.orange![m].ink,
  warningSurface: (m) => tokens.hues.orange![m].calm,
  update: (m) => tokens.hues.blue![m].ink,
  updateForeground: (m) => tokens.hues.blue![m].ink,
  updateSurface: (m) => tokens.hues.blue![m].calm,
};

describe('T3 Code Sorbet theme', () => {
  it('ships dark as the base appearance with a light variant', () => {
    expect(theme.appearance).toBe('dark');
    expect(theme.variants.light).toBeTruthy();
  });

  for (const mode of ['dark', 'light'] as const) {
    it(`matches sorbet-tokens.json in ${mode} mode`, () => {
      const palette = mode === 'dark' ? theme.colors : theme.variants.light;
      for (const [role, token] of Object.entries(ROLE_TOKENS)) {
        expect(palette[role]?.toLowerCase(), role).toBe(
          token(mode)?.toLowerCase()
        );
      }
    });
  }
});
