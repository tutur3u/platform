import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TaskCommentBody } from './TaskCommentBody';
import { parseCommentBlocks } from './taskCommentMarkdown';
import { COMMENT_PARTS, firstParts } from './taskCommentParts';

const show = (body: string) =>
  render(
    <ThemeProvider reducedMotion>
      <TaskCommentBody body={body} locale="en" commentId="c-1" />
    </ThemeProvider>
  );
const more = () => screen.queryByTestId('task-comment-more-c-1');

/** Blocks, and the tokens in them. */
const partsIn = (blocks: ReturnType<typeof parseCommentBlocks>) =>
  blocks.reduce(
    (sum, block) => sum + 1 + ('tokens' in block ? block.tokens.length : 0),
    0
  );

test('an ordinary comment is shown whole', async () => {
  await show('Hello **there**\n\n- one\n- two\n\n![Plan](https://a.test/b)');
  expect(more()).toBeNull();
  expect(screen.getByText('two')).toBeOnTheScreen();
  expect(screen.getByText(/Plan/)).toBeOnTheScreen();
});

test('a long comment goes on with each "Show more" until its end', async () => {
  // Each line is a block with one token.
  const lines = Array.from(
    { length: COMMENT_PARTS + 1 },
    (_, n) => `Line ${n}`
  );
  await show(lines.join('\n'));
  const half = COMMENT_PARTS / 2;
  expect(screen.getByText(`Line ${half - 1}`)).toBeOnTheScreen();
  expect(screen.queryByText(`Line ${half}`)).toBeNull();

  await fireEvent.press(screen.getByText('Show more'));
  expect(screen.getByText(`Line ${half}`)).toBeOnTheScreen();
  expect(screen.queryByText(`Line ${COMMENT_PARTS}`)).toBeNull();

  await fireEvent.press(screen.getByText('Show more'));
  expect(screen.getByText(`Line ${COMMENT_PARTS}`)).toBeOnTheScreen();
  expect(more()).toBeNull();
});

test.each([
  '[a](https://b.test) ',
  '![a](b) ',
  '*a* ',
  '`a` ',
  '<br> ',
  'a\n',
  '# a\n',
  '> *a* b\n',
  '- a\n',
  '```\na\n```\n',
  '|a|\n|-|\n\n',
])('counts every part of %j', (piece) => {
  const blocks = parseCommentBlocks(piece.repeat(COMMENT_PARTS + 1));
  const { shown, more: rest } = firstParts(blocks, COMMENT_PARTS);
  expect(rest).toBe(true);
  expect(partsIn(shown)).toBeLessThanOrEqual(COMMENT_PARTS);
  expect(partsIn(shown)).toBeGreaterThan(COMMENT_PARTS - 3);
  expect(firstParts(blocks, partsIn(blocks))).toEqual({
    shown: blocks,
    more: false,
  });
});
