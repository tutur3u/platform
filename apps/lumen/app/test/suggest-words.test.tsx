import { afterEach, beforeEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AdviceState } from '../src/guidance/types';
import type { FinderModel, Place } from '../src/review/types';
import { AdviceOrigin, SuggestButton } from '../src/ui/components/record-advice';
import { ModelFailure } from '../src/ui/components/model-failure';
import { KeptModels } from '../src/ui/components/model-kept';
import type { GuidanceActions } from '../src/ui/guidance-api';
import { I18nProvider } from '../src/ui/i18n';
import type { ModelList } from '../src/models/types';
import { modelChoicesQuery } from '../src/ui/model-choice-api';

const original = { document: globalThis.document, language: Object.getOwnPropertyDescriptor(navigator, 'language') };
const speak = (value: string) => Object.defineProperty(navigator, 'language', { value, configurable: true });
beforeEach(() => { globalThis.document = { documentElement: {} } as Document; });
afterEach(() => {
  globalThis.document = original.document;
  if (original.language) Object.defineProperty(navigator, 'language', original.language); else Reflect.deleteProperty(navigator, 'language');
});

const at = (place: Place): FinderModel => ({ provider: place === 'cloud' ? 'google' : 'lmstudio', label: place === 'cloud' ? 'Google Gemini' : 'LM Studio', model: 'sample-8b', place });
const show = (place: Place, working: boolean) => {
  const ai: AdviceState = { model: at(place), asked: working ? at(place) : null, error: null, working, auto: false, over: false, result: null };
  return renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><I18nProvider><SuggestButton ai={ai} guidance={{ asking: null, refused: null } as unknown as GuidanceActions} /></I18nProvider></QueryClientProvider>);
};

const SAYS = {
  en: { hint: 'Sample 8B reads this record, the ones around it and your profile. Nothing is changed.', working: 'Sample 8B is reading this record.',
    device: 'Your records stay on this computer.', network: 'Your records are sent to another computer in your network.', cloud: 'Your records are sent to Google Gemini.' },
  vi: { hint: 'Sample 8B đọc bản ghi này, các bản ghi quanh nó và hồ sơ của bạn. Không có gì bị thay đổi.', working: 'Sample 8B đang đọc bản ghi này.',
    device: 'Bản ghi ở lại trên máy này.', network: 'Bản ghi được gửi đến một máy khác trong mạng của bạn.', cloud: 'Bản ghi được gửi đến Google Gemini.' },
};
for (const language of ['en', 'vi'] as const) test(`Suggest says what the model does, then where the records go, in whole sentences (${language})`, () => {
  speak(language);
  const says = SAYS[language];
  for (const place of ['device', 'network', 'cloud'] as const) {
    expect(show(place, false)).toContain(`title="${says.hint} ${says[place]}"`);
    expect(show(place, true)).toContain(`>${says.working} ${says[place]}<`);
  }
});

/** What the server lists: one model with a name of its own that suggests, and one for questions. */
const LIST: ModelList = {
  models: [{ ...at('device'), name: 'Kiln Reader 8B' }], more: [],
  usual: { suggest: at('device'), connect: at('cloud'), ask: at('cloud'), generate: null },
};
const page = (children: ReactNode, list = LIST) => {
  const client = new QueryClient();
  client.setQueryData(modelChoicesQuery.queryKey, list);
  return renderToStaticMarkup(<QueryClientProvider client={client}><I18nProvider>{children}</I18nProvider></QueryClientProvider>);
};

test('a suggestion names its model as the picker does, also one saved before the provider was', () => {
  speak('en');
  const result = { model: 'sample-8b', at: 0, old: false, items: [], questions: [] };
  expect(page(<AdviceOrigin result={{ ...result, provider: 'lmstudio', place: 'device' }} />)).toContain('Suggested by Kiln Reader 8B<');
  expect(page(<AdviceOrigin result={result} />)).toContain('Suggested by Sample 8B<');
});

test('Settings lists only the models kept for one place, each with a way back', () => {
  speak('en');
  expect(page(<KeptModels values={{ 'default.ask.provider': 'google', 'default.ask.model': 'sample-8b' }} />)).toBe('');
  const kept = page(<TooltipProvider><KeptModels values={{ 'default.suggest.provider': 'lmstudio', 'default.suggest.model': 'sample-8b' }} /></TooltipProvider>);
  expect(kept.match(/<li/g)).toHaveLength(1);
  for (const words of ['Kiln Reader 8B', 'On this computer', 'aria-label="Suggestions: Same as questions"']) expect(kept).toContain(words);
  expect(kept).not.toContain('Not ready');
});

test('the button that sends a record to a cloud after a failure says so, also when that cloud answers questions', () => {
  speak('en');
  const cloud = { ...at('cloud'), first: true };
  for (const reads of [false, true]) {
    const failed = page(<ModelFailure job="suggest" model={at('device')} error="mind_reply" onRun={() => {}} />, { ...LIST, models: [at('device'), { ...cloud, reads }] });
    expect(failed).toContain('Try with Sample 8B');
    expect(failed).toContain('your records go to Google Gemini');
  }
});

test('a reached daily limit is said when either button would use a cloud', () => {
  speak('en');
  const words = 'You have reached today’s limit';
  const shown = (place: 'cloud' | 'device', other: 'cloud' | 'device', limit?: string) => page(
    <ModelFailure job="suggest" model={at(place)} error="mind_reply" limit={limit} onRun={() => {}} />, { ...LIST, models: [{ ...at(other), model: 'other-model', first: true }] });
  expect(shown('device', 'cloud', words)).toContain(words);
  expect(shown('cloud', 'device', words)).toContain(words);
  expect(shown('device', 'device', words)).not.toContain(words);
  expect(shown('device', 'cloud')).not.toContain(words);
});
