import { QRCodeSVG } from 'qrcode.react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { qrCode, qrModules } from './qr';

// Rebuilds the modules from the paths the QR library draws.
function encode(value: string) {
  const markup = renderToStaticMarkup(createElement(QRCodeSVG, { value }));
  const size = Number(markup.match(/viewBox="0 0 (\d+)/)?.[1]);
  const rows = Array.from({ length: size }, () => Array(size).fill('0'));
  const path = markup.match(/fill="#000000" d="([^"]+)"/)![1]!;
  for (const [, x, y, width] of path.matchAll(/M(\d+)[ ,](\d+) ?h(\d+)/g))
    rows[Number(y)]!.fill('1', Number(x), Number(x) + Number(width));
  return rows.map((row) => row.join(''));
}

it.each([
  ['en', 'https://tuturuuu.com/download'],
  ['vi', 'https://tuturuuu.com/vi/download'],
] as const)('stores the %s code for its page address', (locale, address) => {
  expect(qrModules(locale)).toEqual(encode(address));
  expect(qrCode(locale, 'Label')).toContain('role="img" aria-label="Label"');
});
