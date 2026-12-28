import assert from 'node:assert/strict';
import test from 'node:test';
import { maySend, type Searched } from '../src/main/chat/words.ts';

test('native Chat prompts keep costs and search destinations in both languages', () => {
  const searches: Searched[] = [
    { place: 'cloud', who: 'Example' },
    { place: 'network', address: 'http://example.test' },
    { place: 'unknown' },
    { place: 'unsure' },
  ];
  for (const language of ['en', 'vi'] as const) {
    for (const search of searches) {
      const prompt = maySend(language, {
        model: {
          provider: 'google',
          model: 'sample',
          label: 'Example',
          place: 'cloud',
        },
        search,
        address: null,
        again: true,
      });
      assert.doesNotMatch(JSON.stringify(prompt), /\blumen\b/i);
      assert.match(prompt.detail, /four more requests|tối đa bốn lượt nữa/);
      assert.match(prompt.detail, /cost money|tốn tiền/);
      if (search.place === 'network')
        assert.match(prompt.detail, /example\.test/);
      if (search.place === 'unsure') assert.match(prompt.detail, /LM Studio/);
    }
  }
});
