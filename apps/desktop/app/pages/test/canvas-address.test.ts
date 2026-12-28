import { expect, test } from 'bun:test';
import { canvasAddress } from '../src/server/canvas-address';

test('Windows and POSIX canvas files share one asset URL', () => {
  const file = 'fonts/Assistant/Assistant-Bold.woff2';
  const url = '/assets/excalidraw/' + file;
  const windows = String.raw`fonts\Assistant\Assistant-Bold.woff2`;
  expect(canvasAddress(windows, '\\')).toBe(url);
  expect(canvasAddress(file, '/')).toBe(url);
  expect(canvasAddress('index.css', '\\')).toBe('/assets/excalidraw/index.css');
  for (const path of ['..\\file', 'C:\\file', '\\file', 'a\\\\b', 'a/b', 'a%2fb'])
    expect(() => canvasAddress(path, '\\')).toThrow();
  expect(() => canvasAddress('a\\b', '/')).toThrow();
});
