import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react-native';
import { connectedFeatures } from '../connected/shell/features';
import { appLogo, hasLogo } from './app-logos';
import { AppLogo } from './AppLogo';
import { ThemeProvider } from './theme';

test('the logos are those of Tuturuuu Desktop', () => {
  const read = (path: string) => readFileSync(join(__dirname, path), 'utf8');
  expect(read('app-logos.ts')).toBe(
    read('../../../desktop/app/src/shared/apps/logos.ts')
  );
});

test('every app on the phone has a logo of its own', async () => {
  const drawn = new Set<string>();
  for (const { id } of connectedFeatures) {
    const name = id === 'home' ? 'platform' : id;
    expect({ id, known: hasLogo(name) }).toEqual({ id, known: true });
    if (hasLogo(name)) drawn.add(appLogo(name));
  }
  expect(drawn.size).toBe(connectedFeatures.length);
});

test.each([
  ['habits', 'app-logo-habits'],
  ['home', 'app-logo-platform'],
  ['something-new', 'app-logo-none'],
])('%s is drawn as %s', async (app, id) => {
  await render(
    <ThemeProvider reducedMotion>
      <AppLogo app={app} />
    </ThemeProvider>
  );
  expect(screen.getByTestId(id, { includeHiddenElements: true })).toBeTruthy();
});
