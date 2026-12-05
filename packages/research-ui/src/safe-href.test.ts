import { describe, expect, it } from 'vitest';
import { safeExternalHref } from './safe-href';

describe('safeExternalHref', () => {
  it.each([
    ['https://example.com/report.pdf', 'https://example.com/report.pdf'],
    ['http://example.com', 'http://example.com/'],
    ['HTTPS://Example.COM/a?b=1#c', 'https://example.com/a?b=1#c'],
    ['hTtP://example.com/x', 'http://example.com/x'],
  ])('allows %s', (value, expected) => {
    expect(safeExternalHref(value)).toBe(expected);
  });

  it.each([
    ['javascript:alert(1)'],
    ['JaVaScRiPt:alert(1)'],
    [' javascript:alert(1)'],
    ['\tjavascript:alert(1)'],
    ['\u0000javascript:alert(1)'],
    ['java\tscript:alert(1)'],
    ['java\nscript:alert(1)'],
    ['\u200bjavascript:alert(1)'],
    ['&#106;avascript:alert(1)'],
    ['&#x6A;avascript:alert(1)'],
    ['javascript&colon;alert(1)'],
    ['javascript%3Aalert(1)'],
    ['%6Aavascript:alert(1)'],
    ['&#104;ttps://example.com'],
    ['%68ttps://example.com'],
    ['data:text/html,<script>alert(1)</script>'],
    ['DATA:image/svg+xml;base64,PHN2Zz4='],
    ['vbscript:msgbox(1)'],
    ['file:///etc/passwd'],
    ['blob:https://example.com/uuid'],
    ['//evil.example'],
    ['\\\\evil.example'],
    ['/\\evil.example'],
    ['https:evil.example'],
    ['https:/evil.example'],
    ['https:///evil.example'],
    ['https:\\\\evil.example'],
    ['  https://example.com'],
    ['https://example.com\n'],
    ['https://exa\u0007mple.com'],
    ['https://example.com/\u00a0x'],
    ['https://example.com/\u2028'],
    ['https://user:secret@example.com'],
    ['mailto:someone@example.com'],
    ['ftp://example.com'],
    ['report.pdf'],
    ['http://'],
    ['https://[not-an-ip'],
    [''],
    [`https://example.com/${'a'.repeat(2100)}`],
  ])('refuses %j', (value) => {
    expect(safeExternalHref(value)).toBeNull();
  });

  it.each([[null], [undefined], [42], [{ href: 'https://example.com' }]])(
    'refuses non-string %j',
    (value) => {
      expect(safeExternalHref(value)).toBeNull();
    }
  );
});
