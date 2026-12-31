import type { Client } from '../../shared/account-security.ts';

type Names = readonly (readonly [RegExp, string])[];

/** In this order: most of them also name Chrome or Safari. */
const BROWSERS: Names = [
  [/Edg(?:e|A|iOS)?\//u, 'Edge'],
  [/OPR\/|Opera/u, 'Opera'],
  [/SamsungBrowser\//u, 'Samsung Internet'],
  [/FxiOS\/|Firefox\//u, 'Firefox'],
  [/CriOS\/|Chrome\//u, 'Chrome'],
  [/Safari\//u, 'Safari'],
];
const SYSTEMS: Names = [
  [/iPad/u, 'iPadOS'],
  [/iPhone|iPod/u, 'iOS'],
  [/Android/u, 'Android'],
  [/CrOS/u, 'ChromeOS'],
  [/Windows/u, 'Windows'],
  [/Mac OS X|Macintosh/u, 'macOS'],
  [/Linux/u, 'Linux'],
];
const TOOLS: Names = [
  [/^(?:ttr|tuturuuu-cli)\//iu, 'Tuturuuu CLI'],
  [/^curl\//iu, 'curl'],
  [/^python-/iu, 'Python'],
  [/^go-http-client\//iu, 'Go'],
  [/^(?:node$|node-fetch\/|undici)/iu, 'Node.js'],
  [/^okhttp\//iu, 'OkHttp'],
];

const nameIn = (names: Names, text: string) =>
  names.find(([mark]) => mark.test(text))?.[1] ?? '';

/** Reads the name that a client gave itself as it signed in. */
export function clientOf(value: unknown): Client {
  const text = typeof value === 'string' ? value.slice(0, 1_000).trim() : '';
  const system = nameIn(SYSTEMS, text);
  if (/^Dart\/|\(dart:io\)|^Tuturuuu(?:-mobile)?\//iu.test(text))
    return { kind: 'app', name: '', system };
  if (/Electron\/|\bT3Code/u.test(text))
    return { kind: 'desktop-app', name: '', system };
  const tool = nameIn(TOOLS, text);
  if (tool) return { kind: 'tool', name: tool, system };
  const browser = nameIn(BROWSERS, text);
  return { kind: browser ? 'browser' : 'unknown', name: browser, system };
}
