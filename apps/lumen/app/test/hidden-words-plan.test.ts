import { expect, test } from 'bun:test';
import type { LumenError } from '../src/errors';
import { asWritten } from '../src/secrets/hidden';
import { edit, planSetup } from './plan-card-setup';

const KEY = `sk${'-'}${'Zq7Xw2'.repeat(5)}`;
const code = (work: () => unknown) => { try { work(); } catch (error) { return (error as LumenError).code; } return 'saved'; };

test('a yes in a chat does not put hidden words in place of a value, and Undo of a plan asks before it does', () => {
  const at = planSetup();
  try {
    const [note] = at.store.createRecords('default-notes', [{ title: 'Lamp', body: `Its key is ${KEY}` }]);
    const says = (body: string) => at.check('Yes, please do that', [edit(note!.id, 'body', body)], { before: [{ text: `Shall I set the Body of Lamp to ${body}?`, of: 'answer' }], agreed: true }).steps;
    const steps = says('Its key is [redacted], in the hall');
    expect(steps).toHaveLength(1);
    expect(code(() => at.save(steps))).toBe('text_hidden');
    expect(at.data(note!.id).body).toBe(`Its key is ${KEY}`);
    asWritten(() => at.store.updateRecord(note!.id, { title: 'Lamp', body: 'Its key is [redacted]' }));
    const made = at.save(says('Its key is in the drawer'));
    expect(code(() => at.undo(made))).toBe('restore_hidden');
    expect(at.data(note!.id).body).toBe('Its key is in the drawer');
    expect(code(() => asWritten(() => at.undo(made)))).toBe('saved');
    expect(at.data(note!.id).body).toBe('Its key is [redacted]');
  } finally { at.close(); }
});
