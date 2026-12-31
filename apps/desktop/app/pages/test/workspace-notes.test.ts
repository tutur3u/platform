import { NotesProblem, problemKey } from '../src/ui/routes/own-notes/read-problem';
import { expect, test } from 'bun:test';
import { noteFields } from '../../src/main/this-mac/fields.ts';
import { workspaceNotes } from '../../src/main/places/apps/notes.ts';
import { textSchema } from '../src/ui/components/formatted-text/extensions';
import { toPage, toStored } from '../src/ui/components/formatted-text/kept';

const schema = textSchema();
const doc = {
  type: 'doc',
  content: [{
    type: 'paragraph',
    attrs: { textAlign: 'center' },
    content: [{ type: 'text', text: 'Hẹn gặp lúc 9 giờ', marks: [{ type: 'bold' }] }],
  }],
};

const examples = {
  formatted: doc,
  empty: { type: 'doc', content: [] },
  picture: {
    type: 'doc',
    content: [...doc.content, { type: 'image', attrs: { src: 'https://example.invalid/a' } }],
  },
};
for (const [name, body] of Object.entries(examples)) {
  test(`workspace note round trip through the Mac editor schema: ${name}`, async () => {
    const note = {
      id: '00000000-0000-4000-8000-000000000003',
      ws_id: 'example', creator_id: 'example-user', title: null,
      archived: false, deleted: false, content: body,
    };
    const ask = Object.assign(
      async (_route: string, given?: Record<string, unknown>) =>
        given?.archived === '0' ? [note] : [],
      { workspace: note.ws_id, person: note.creator_id, dated: async () => {
        throw new Error('Unexpected dated request');
      } }
    );
    const row = await workspaceNotes.kinds.note!.load(ask, note.id);
    expect(row?.fields.content).toBe(JSON.stringify(body));
    const mac = noteFields({ ...row!.fields, title: note.title ?? '' });
    expect(JSON.parse(mac.content)).toEqual(body);
    const page = toPage(mac.content, schema);
    expect(page).not.toBeNull();
    const stored = toStored(schema.nodeFromJSON(page!).toJSON());
    expect(JSON.parse(JSON.stringify(stored))).toEqual(body);
  });
}

test('workspace notes distinguish access, connectivity and missing notes', () => {
  const reasons = ['offline', 'no-access', 'sign-in', 'stopped', 'damaged', 'too-new', 'failed'] as const;
  const keys = new Set(reasons.map(why => problemKey(new NotesProblem({ is: 'closed', why }))));
  keys.add(problemKey(new NotesProblem({ is: 'gone' })));
  expect(keys.size).toBe(8);
});
