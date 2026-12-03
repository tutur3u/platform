import { expect, it } from 'vitest';
import { countGoogleSearchQueries } from './google-search-usage';

const search = { toolName: 'server:GOOGLE_SEARCH_WEB' };
const step = (webSearchQueries: string[]) => ({
  toolCalls: [search],
  providerMetadata: { google: { groundingMetadata: { webSearchQueries } } },
});
it('counts Gemini 3 queries instead of one native invocation', () => {
  expect(
    countGoogleSearchQueries(
      'google/gemini-3.5-flash-lite',
      step(['one', 'two', '', 'one']),
      [search]
    )
  ).toBe(2);
  expect(
    countGoogleSearchQueries('google/gemini-2.5-flash', step(['one', 'two']), [
      search,
    ])
  ).toBe(1);
});
it('counts each provider prompt without duplicating top-level metadata', () => {
  const response = {
    ...step(['three']),
    steps: [step(['one', 'two']), step(['three'])],
  };
  expect(
    countGoogleSearchQueries('gemini-3-flash', response, [search, search])
  ).toBe(3);
  expect(
    countGoogleSearchQueries('gemini-2.5-flash', response, [search, search])
  ).toBe(2);
});
it('retains known native usage when optional metadata is unavailable', () => {
  expect(
    countGoogleSearchQueries('google/gemini-3-flash', {}, [search, search])
  ).toBe(2);
});

it('uses final response metadata when the native step omits optional metadata', () => {
  expect(
    countGoogleSearchQueries(
      'google/gemini-3.5-flash-lite',
      {
        ...step(['one', 'two']),
        steps: [{ toolCalls: [search] }],
      },
      [search]
    )
  ).toBe(2);
});
it('does not charge blank query entries even when a native tool event exists', () => {
  expect(
    countGoogleSearchQueries(
      'google/gemini-3-flash',
      {
        steps: [step(['', '   '])],
      },
      [search]
    )
  ).toBe(0);
});

it('counts reported Gemini 4 text queries and leaves a nested Mira tool to its own reservation', () => {
  const model = 'google-vertex/gemini-4-hydrogen';
  const nested = { toolName: 'google_search' };
  expect(countGoogleSearchQueries(model, step(['one', 'two']), [search])).toBe(
    2
  );
  expect(
    countGoogleSearchQueries(
      model,
      {
        sources: [{ url: 'https://example.com' }],
        toolCalls: [nested],
      },
      [nested]
    )
  ).toBe(0);
});

it('does not bill other providers for Google Search', () => {
  expect(
    countGoogleSearchQueries(
      'openai/gpt-6',
      {
        sources: [{ url: 'https://example.com' }],
      },
      []
    )
  ).toBe(0);
});

it('counts Vertex queries on either metadata key and never adds the duplicate alias', () => {
  const model = 'google-vertex/gemini-4-hydrogen';
  const metadata = {
    groundingMetadata: { webSearchQueries: ['one', 'two'] },
  };
  for (const providerMetadata of [
    { googleVertex: metadata },
    { vertex: metadata },
    { googleVertex: metadata, vertex: metadata },
  ]) {
    expect(
      countGoogleSearchQueries(
        model,
        { steps: [{ toolCalls: [search] }], providerMetadata },
        [search]
      )
    ).toBe(2);
  }
});
