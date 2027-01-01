import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { ThemeProvider } from '../../ui';
import type { TipTapNode } from '../documents/editTypes';
import { NoteFormattedBlocks } from './NoteFormattedBlocks';

const text = (words: string, ...marks: object[]) => ({
  type: 'text',
  text: words,
  marks,
});
const node = (type: string, content: unknown[] = [], attrs: object = {}) => ({
  type,
  content,
  attrs,
});
const paragraph = (words: string) => node('paragraph', [text(words)]);

const show = (...nodes: unknown[]) =>
  render(
    <ThemeProvider mode="light">
      <NoteFormattedBlocks
        nodes={nodes as TipTapNode[]}
        locale="en"
        onOpenLink={jest.fn()}
      />
    </ThemeProvider>
  );
const styleOf = (words: string) =>
  StyleSheet.flatten(screen.getByText(words).props.style);

test('shows marks, also several at once', async () => {
  await show(
    node('paragraph', [
      text('Both', { type: 'bold' }, { type: 'underline' }, { type: 'strike' }),
      text('Slanted', { type: 'italic' }),
      // A fixed color could not be read on the other theme.
      text('Dark', { type: 'textStyle', attrs: { color: '#000000' } }),
      text('Plain'),
    ])
  );
  expect(styleOf('Both')).toMatchObject({
    fontWeight: '700',
    textDecorationLine: 'underline line-through',
  });
  expect(styleOf('Slanted').fontStyle).toBe('italic');
  expect(styleOf('Dark').color).toBe(styleOf('Plain').color);
});

test('numbers lists from their start and says what is done', async () => {
  await show(
    node('orderedList', [node('listItem', [paragraph('Third')])], { start: 3 }),
    node('taskList', [
      node('taskItem', [paragraph('A')], { checked: true }),
      node('taskItem', [paragraph('B')], { checked: 'indeterminate' }),
      node('taskItem', [paragraph('C')], { checked: false }),
    ])
  );
  expect(screen.getByText('3.')).toBeTruthy();
  for (const label of ['Done', 'Started', 'Not done']) {
    expect(screen.getByLabelText(label)).toBeTruthy();
  }
});

test('shows tables, mentions and line breaks', async () => {
  await show(
    node('table', [
      node('tableRow', [node('tableHeader', [paragraph('Day')])]),
      node('tableRow', [node('tableCell', [paragraph('Monday')])]),
    ]),
    node('paragraph', [
      text('See '),
      node('mention', [], { displayName: 'Fix it', entityType: 'task' }),
      node('hardBreak'),
      text('below'),
    ])
  );
  expect(screen.getByText('Day')).toBeTruthy();
  expect(screen.getByText('Monday')).toBeTruthy();
  expect(screen.getByText('See #Fix it\nbelow')).toBeTruthy();
});

test('never leaves something out silently', async () => {
  await show(
    node('image', [], { src: 'https://example.test/a.png' }),
    node('image', [], { alt: 'A chart' }),
    node('paragraph', [node('mention', [], { entityType: 'task' })]),
    node('youtube', [], { src: 'https://example.test/v' }),
    node('chart'),
    node('callout', [paragraph('Inside a box')]),
    node('details', [text('Bare words')])
  );
  expect(screen.getByText('Image, not shown in this app')).toBeTruthy();
  expect(
    screen.getByText('Image, not shown in this app: A chart')
  ).toBeTruthy();
  expect(screen.getByText('#Unknown')).toBeTruthy();
  expect(screen.getByText('Video, not shown in this app')).toBeTruthy();
  expect(screen.getByText('Not shown in this app')).toBeTruthy();
  expect(screen.getByText('Inside a box')).toBeTruthy();
  expect(screen.getByText('Bare words')).toBeTruthy();
});

test('shows what is nested very deeply, and survives broken parts', async () => {
  let deep: object = node('listItem', [
    paragraph('At the bottom'),
    node('image'),
  ]);
  for (let level = 0; level < 500; level += 1) {
    deep = node('blockquote', [deep]);
  }
  await show(
    deep,
    { type: 'paragraph', content: 'wrong' },
    { type: 'heading', content: [null, 7, { text: 'no type' }] },
    { type: 'bulletList', content: [{ type: 'listItem' }] }
  );
  expect(
    screen.getByText('At the bottom [Image, not shown in this app]')
  ).toBeTruthy();
});

test('looks like a link only where one opens', async () => {
  const link = (href: string) => ({ type: 'link', attrs: { href } });
  await show(
    node('paragraph', [
      text('Page', link('https://example.test/a')),
      text('Mail', link('mailto:a@example.test')),
      text('Long', link(`https://example.test/${'a'.repeat(3000)}`)),
      text('Plain'),
    ])
  );
  expect(styleOf('Page').textDecorationLine).toBe('underline');
  for (const words of ['Mail', 'Long']) {
    expect(styleOf(words)).toEqual(styleOf('Plain'));
  }
});

test("another note's title is not shown", async () => {
  await show(
    node('paragraph', [
      node('mention', [], { displayName: 'Its title', entityType: 'note' }),
    ])
  );
  expect(screen.getByText('Linked note')).toBeTruthy();
  expect(screen.queryByText(/Its title/)).toBeNull();
});
