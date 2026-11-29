import { describe, expect, it } from 'vitest';
import { parseAiModelCommand } from './ai-models';

describe('ttr ai models', () => {
  it('preserves the provider-qualified ID for show', () => {
    expect(
      parseAiModelCommand(['models', 'show', 'google/test'], { json: true })
    ).toEqual({ query: { id: 'google/test' } });
  });

  it.each(['enable', 'disable', 'set-default', 'link-plan', 'unlink-plan'])(
    'keeps %s in dry-run mode',
    (action) => {
      const flags = action.endsWith('-plan') ? { plan: 'pro' } : {};
      expect(
        parseAiModelCommand(['models', action, 'google/test'], {
          ...flags,
          'dry-run': true,
        })
      ).toMatchObject({ body: { action, id: 'google/test', dryRun: true } });
    }
  );

  it.each(['sync', 'stop', 'resume'])('keeps %s in dry-run mode', (action) => {
    expect(
      parseAiModelCommand(['models', action], { 'dry-run': true })
    ).toMatchObject({ body: { action, dryRun: true } });
  });

  it('fails closed on misspelled or ambiguous mutation flags', () => {
    expect(() =>
      parseAiModelCommand(['models', 'disable', 'google/test'], {
        dryrun: true,
      })
    ).toThrow();
    expect(() =>
      parseAiModelCommand(['models', 'sync'], { 'dry-run': 'false' })
    ).toThrow();
    expect(() =>
      parseAiModelCommand(['models', 'link-plan', 'google/test'], {})
    ).toThrow();
    expect(() =>
      parseAiModelCommand(['models', 'set-default', 'google/test'], {
        global: true,
        plan: 'PRO',
      })
    ).toThrow();
  });
});
