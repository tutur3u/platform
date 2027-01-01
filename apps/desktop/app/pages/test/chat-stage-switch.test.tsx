import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import type { FigureCheck } from '../../src/shared/mira-stage';
import { figureQuery, StageHint } from '../src/ui/app/settings/stage-hint';
import { en } from '../src/ui/app/texts/labs';
import { MiraStage, stageQuery } from '../src/ui/routes/chat/stage';
import { I18nProvider } from '../src/ui/i18n';

const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
function draw(what: ReactNode, key: readonly string[], value: unknown) {
  const client = new QueryClient();
  client.setQueryData(key, value);
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language: 'en' },
  });
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  try {
    return renderToString(
      <I18nProvider>
        <QueryClientProvider client={client}>{what}</QueryClientProvider>
      </I18nProvider>
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (before) Object.defineProperty(globalThis, 'navigator', before);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
}

test('the chat has nothing of it while the switch is off or this build has none', () => {
  const chat = (here: boolean, isOn: boolean) =>
    draw(
      <MiraStage pending={undefined} here={here} />,
      stageQuery.queryKey,
      isOn
    );
  expect(chat(true, false)).toBe('');
  expect(chat(false, true)).toBe('');
});

test('Settings says in one line who made the figure or why none shows, and only while it is on', () => {
  const hint = (isOn: boolean, check: FigureCheck) =>
    draw(<StageHint isOn={isOn} />, figureQuery.queryKey, check);
  const lines = {
    ready: en['labs.stageBy'],
    missing: en['labs.stageMissing'],
    damaged: en['labs.stageDamaged'],
  };
  for (const [check, line] of Object.entries(lines)) {
    expect(hint(true, check as FigureCheck)).toContain(line);
    expect(hint(false, check as FigureCheck)).not.toContain(line);
  }
});
