import { expect, test } from 'bun:test';
import type { AnswerSpeed } from '../src/chat/types';
import { browserPage } from './browser-page';

browserPage();

test('the details of an answer say how much of the question was reused and kept, and nothing when none was', async () => {
  const [{ renderToStaticMarkup }, { TokenRows }, { I18nProvider }] = await Promise.all([
    import('react-dom/server'), import('../src/ui/components/answer-stats'), import('../src/ui/i18n'),
  ]);
  const shown = (more: Partial<AnswerSpeed>) => {
    const speed = { totalMs: 2_000, inputTokens: 10_000, outputTokens: 100, ...more };
    return renderToStaticMarkup(<I18nProvider><TokenRows speed={speed} activity={{ mode: 'standard', steps: [], speed }} /></I18nProvider>).replace(/<\/d[dt]><d[dt][^>]*>/g, ': ').replace(/<\/div>/g, '\n').split(/<[^>]*>/).join('').trim().split('\n');
  };
  expect(shown({ cacheReadTokens: 6_000, cacheWriteTokens: 3_000 })).toEqual([
    'Read: 10,000 tokens', 'Of which reused: 6,000 tokens', 'Of which kept for the next question: 3,000 tokens', 'Written: 100 tokens',
  ]);
  expect(shown({})).toEqual(['Read: 10,000 tokens', 'Written: 100 tokens']);
}, 60_000);

test('a cost that can be higher than counted says at least', async () => {
  const [{ renderToStaticMarkup }, { UsageCharge }, { I18nProvider }] = await Promise.all([
    import('react-dom/server'), import('../src/ui/components/usage-charge'), import('../src/ui/i18n'),
  ]);
  const shown = (more: object) => renderToStaticMarkup(<I18nProvider><UsageCharge value={{ inputTokens: 90, outputTokens: 10, totalTokens: 100, costUsd: 0.25, ...more }} /></I18nProvider>).split(/<[^>]*>/).join('');
  expect(shown({})).toBe('100 tokens · about $0.25');
  expect(shown({ atLeast: 1 })).toBe('100 tokens · at least $0.25');
  expect(shown({ costUsd: null, atLeast: 1 })).toBe('100 tokens · Cost unknown');
  // A chat with a request of unknown cost: what is known is a lower limit, and free ones say nothing about the rest.
  expect(shown({ unpriced: 1 })).toBe('100 tokens · at least $0.25');
  expect(shown({ costUsd: 0, unpriced: 1 })).toBe('100 tokens · Cost unknown');
}, 60_000);
