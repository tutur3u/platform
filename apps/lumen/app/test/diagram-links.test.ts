import { expect, test } from 'bun:test';
import { asPicture } from '../src/ui/components/mermaid-image';

const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';

test('a diagram with a link says what its names mean, so that it loads as a picture', () => {
  const drawn = '<svg id="d" xmlns="http://www.w3.org/2000/svg"><a xlink:href="https://example.com"><text>Paint</text></a></svg>';
  expect(asPicture(drawn)).toBe(drawn.replace('<svg', `<svg ${XLINK}`));
  // Said twice, it would not load either.
  expect(asPicture(asPicture(drawn))).toBe(asPicture(drawn));
  // What stands further inside does not count for the whole.
  expect(asPicture(`<svg id="d"><svg ${XLINK}></svg></svg>`)).toStartWith(`<svg ${XLINK} id="d">`);
});
