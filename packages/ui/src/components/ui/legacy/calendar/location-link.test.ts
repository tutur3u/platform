import { describe, expect, it } from 'vitest';
import { locationLink } from './location-link';

describe('locationLink', () => {
  it('opens Tuturuuu Meet room and legacy meeting links in Meet', () => {
    for (const href of [
      'https://tuturuuu.com/meet/r/bwkhfrfc0-hf9ttx0m8-h9x8kmr8',
      'https://tuturuuu.com/meet/ws-id/meetings/5e5217de-0000-4000-8000-000000000000',
      'https://meet.tuturuuu.com/r/bwkhfrfc0-hf9ttx0m8-h9x8kmr8',
      'https://meet.tuturuuu.com/ws-id/meetings/5e5217de-0000-4000-8000-000000000000',
    ]) {
      expect(locationLink(href)).toEqual({
        kind: 'meet',
        href,
        labelKey: 'open_in_meet',
      });
    }
    expect(
      locationLink('  https://tuturuuu.com/meet/vi/e/team-sync  ')?.kind
    ).toBe('meet');
  });

  it('only treats room, event and meeting pages on production https origins as Meet', () => {
    for (const href of [
      'https://tuturuuu.com/meet',
      'https://tuturuuu.com/meet/api/auth/logout',
      'https://meet.tuturuuu.com/api/auth/logout',
      'https://tuturuuu.com/meet/r/abc/../../api/auth/logout',
      'https://tuturuuu.com/meet/r/%2e%2e',
      'https://tuturuuu.com/meet/r/abc/extra',
      'http://meet.tuturuuu.com/r/abc',
      'http://tuturuuu.com/meet/r/abc',
      'http://localhost:7807/r/abc',
      'https://meet.tuturuuu.localhost/r/abc',
      'https://xn--tuturuu-n0a.com/meet/r/abc',
      'https://meet.tuturuuu.com.evil.example/r/abc',
    ]) {
      expect(locationLink(href)?.kind).toBe('link');
    }
    // Protocol-relative and single-part credential forms never become Meet.
    expect(locationLink('//meet.tuturuuu.com/r/abc')?.kind).toBe('maps');
    expect(locationLink('https://user@meet.tuturuuu.com/r/abc')).toBeNull();
    expect(locationLink('https://:pass@meet.tuturuuu.com/r/abc')).toBeNull();
  });

  it('opens other http(s) URLs as plain links, including look-alike Meet paths', () => {
    for (const href of [
      'https://example.com/agenda',
      'http://example.com/',
      'https://tuturuuu.com/meeting/r/abc',
      'https://tuturuuu.com/calendar',
      'https://meet.tuturuuu.com.evil.example/r/abc',
    ]) {
      expect(locationLink(href)).toEqual({
        kind: 'link',
        href,
        labelKey: 'open_link',
      });
    }
  });

  it('never links non-http schemes or URLs with credentials', () => {
    for (const value of [
      'javascript:alert(1)',
      'JavaScript:alert(document.cookie)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'mailto:lan@example.com',
      'https://user:pass@tuturuuu.com/meet/r/abc',
    ]) {
      expect(locationLink(value)).toBeNull();
    }
  });

  it('searches a plain address on Google Maps', () => {
    expect(locationLink('12 Lê Lợi, Quận 1')).toEqual({
      kind: 'maps',
      href: 'https://www.google.com/maps/search/?api=1&query=12%20L%C3%AA%20L%E1%BB%A3i%2C%20Qu%E1%BA%ADn%201',
      labelKey: 'open_in_maps',
    });
    expect(locationLink('Room 5: east wing')?.kind).toBe('maps');
  });

  it('has no link for an empty or oversized location', () => {
    expect(locationLink('')).toBeNull();
    expect(locationLink('   ')).toBeNull();
    expect(locationLink(null)).toBeNull();
    expect(locationLink(undefined)).toBeNull();
    expect(locationLink(`https://example.com/${'a'.repeat(2048)}`)).toBeNull();
  });
});
