import { afterEach } from 'bun:test';

/**
 * All test files run in one process and share the React contexts of the pages.
 * `renderToReadableStream` and the other streaming renderers of the server
 * leave their mark on each context they draw, and every later mount of it then
 * warns, thousands of lines in one run. The test in which that shows fails.
 */
const WARNING = 'Detected multiple renderers';
const print = console.error;
let warned = false;

console.error = (...said: unknown[]) => {
  warned ||= String(said[0]).includes(WARNING);
  print(...said);
};

afterEach(() => {
  if (!warned) return;
  warned = false;
  throw new Error(
    `React: "${WARNING}". A test drew on the server with a streaming renderer. Use renderToStaticMarkup, see test/late-markup.ts.`
  );
});
