import { readdirSync, readFileSync } from 'node:fs';

/** Every file of the main process, with its text. */
export const sources = () => {
  const root = new URL('../src/main/', import.meta.url);
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => ({
      name,
      text: readFileSync(new URL(name, root), 'utf8'),
    }));
};
export const filesWith = (pattern: RegExp) =>
  sources()
    .filter(({ text }) => pattern.test(text))
    .map(({ name }) => name)
    .sort();
