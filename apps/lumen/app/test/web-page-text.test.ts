import { expect, test } from 'bun:test';
import { parseDocument } from '../src/data/document-parse';

const read = async (page: string) => {
  const { text, title } = await parseDocument(Buffer.from(page), 'text/html');
  return { title, text: text.replace(/\s+/g, ' ') };
};
const tides = { title: 'Tides', text: 'High at noon' };

test('a web page is read whichever of <html>, <head> and <body> it leaves out', async () => {
  for (const page of [
    '<!doctype html><html lang="en"><head><title>Tides</title></head><body><p>High at noon</p></body></html>',
    '<title>Tides</title><body>High at noon</body>',
    '<!DOCTYPE html><title>Tides</title><p>High at noon</p>',
    '<!doctype html>\n<html>\n<head><title>Tides</title></head>\n<p>High at noon</p>\n</html>',
    '<html><title>Tides</title><body class="page"><p>High at noon</p></body></html>',
    '<html><head><title>Tides</title></head><script>hidden()</script><body><p>High at noon</p></body></html>',
    '<head><meta charset="utf-8"><title>Tides</title></head><body><p>High at noon</p></body>',
    '<!-- saved page --><title>Tides</title><script>hidden()</script><p>High at noon</p>',
  ]) expect({ page, ...await read(page) }).toEqual({ page, ...tides });
  expect(await read('<p>High at noon</p>')).toEqual({ title: undefined, text: 'High at noon' });
  expect(await read('High at noon')).toEqual({ title: undefined, text: 'High at noon' });
});
