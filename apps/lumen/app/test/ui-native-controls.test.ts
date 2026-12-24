import { expect, test } from 'bun:test';
import { Glob } from 'bun';

const ROOT = `${import.meta.dir}/../src/ui/`;
/** Drawn by the browser or the system, so it looks the same in no design of ours. */
const NATIVE = [
  /<(?:select|option|datalist|progress|meter|dialog)[\s>]/g,
  /type=(?:"|\{[^}\n]*')(?:checkbox|radio|range|date|datetime-local|time|month|week|color|file)(?:"|')/g,
];
/** Where one is right, how many there are, and why. `<details>` is not a control and has no picture of its own to replace. */
const ALLOWED: Record<string, [count: number, why: string]> = {
  'components/add-data.tsx': [2, 'Hidden file and folder choosers behind our buttons: only the browser can open files.'],
  'components/capture-bubble.tsx': [1, 'A hidden file chooser behind our button.'],
  'components/chat-composer.tsx': [1, 'A hidden file chooser behind our button.'],
  'components/entry/block-form.tsx': [1, 'A hidden file chooser behind our button.'],
  'components/files/keep-original.tsx': [1, 'A hidden file chooser behind our button.'],
  'components/import-dialog.tsx': [1, 'A hidden file chooser behind our button.'],
  'components/settings-data.tsx': [1, 'A hidden file chooser behind our button.'],
  'components/source-intake.tsx': [1, 'A hidden file chooser behind our button.'],
  'components/voice-dictation.tsx': [1, 'A hidden file chooser behind our button.'],
  'routes/explorer/sources.tsx': [1, 'A hidden file chooser behind our button.'],
  'routes/home/start.tsx': [1, 'A hidden file chooser behind our button.'],
  'components/retrieval-settings.tsx': [1, 'A hidden file chooser behind our button.'],
};
const found = (source: string) => NATIVE.flatMap((pattern) => source.match(pattern) ?? []);

test('the search finds each kind, and not our own components', () => {
  for (const source of ['<select value={a}>', '<progress\n', '<input type="checkbox" />', '<Input type="date" />', "<Input type={field.type === 'date' ? 'date' : 'text'} />", '<input type="range" />'])
    expect([source, found(source).length]).toEqual([source, 1]);
  for (const source of ['<Select value={a}>', '<Progress value={1} />', '<Input type="number" />', '<Option>', '<DateInput />', "type: 'date'", '<Button type="button">']) expect([source, found(source)]).toEqual([source, []]);
});

test('no page uses a control that the browser draws', async () => {
  const native: Record<string, number> = {};
  for await (const file of new Glob('**/*.tsx').scan(ROOT)) {
    const count = found(await Bun.file(ROOT + file).text()).length;
    if (count) native[file] = count;
  }
  // Use the shared component instead. Add a file to ALLOWED only with a reason.
  expect(native).toEqual(Object.fromEntries(Object.entries(ALLOWED).map(([file, [count]]) => [file, count])));
});
