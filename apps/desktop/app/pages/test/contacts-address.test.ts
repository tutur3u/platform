import { expect, test } from 'bun:test';

// `place` reads the address of its document when it is loaded.
Object.defineProperty(globalThis, 'location', {
  configurable: true,
  value: { hash: '' },
});
const { partsOf } = await import('../src/ui/app/place');
const { entryAt } = await import('../src/ui/app/use-entry-address');
Reflect.deleteProperty(globalThis, 'location');

test('only an address of Contacts with an ID asks for a person', () => {
  const at = (path: string) => entryAt('contacts', partsOf(path));
  expect(at('/contacts/a-1')).toBe('a-1');
  expect(at('/contacts')).toBeUndefined();
  // The address is ahead of the page while another app opens.
  expect(at('/docs/a-1')).toBeUndefined();
  expect(at('/')).toBeUndefined();
});

test('a note result can only open its own note address', () => {
  const at = (path: string) => entryAt('notes', partsOf(path));
  expect(at('/notes/n-1')).toBe('n-1');
  expect(at('/contacts/n-1')).toBeUndefined();
  expect(at('/notes')).toBeUndefined();
  expect(at('/notes/n-1/extra')).toBeUndefined();
});
