import { expect, test } from 'bun:test';
import { savedKeyRows, type ProviderKeys } from '../src/ui/keys-api';

function provider(name: string, set = false, pending = false): ProviderKeys {
  return { name, label: name, active: set ? 'default' : null,
    slots: [{ id: 'default', label: '', set, pending, removal: null }] };
}

test('unconfigured providers leave an empty list', () => {
  expect(savedKeyRows([provider('google'), provider('openai')])).toEqual([]);
});

test('duplicate labels retain provider identity and a pending removal remains actionable', () => {
  const first = provider('google', true);
  const second = provider('openai', true);
  first.slots.push({ id: 'other', label: 'Team', set: true, pending: false, removal: null });
  const rows = savedKeyRows([second, first, provider('anthropic', false, true)]);
  expect(rows.map(({ provider, slot }) => [provider.name, slot.id])).toEqual([
    ['anthropic', 'default'], ['google', 'default'], ['openai', 'default'], ['google', 'other'],
  ]);
  expect(rows[0]?.slot.pending).toBe(true);
});
