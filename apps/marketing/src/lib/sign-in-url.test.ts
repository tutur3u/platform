import { describe, expect, it } from 'vitest';
import { signInUrl } from './sign-in-url';

describe('Marketing sign-in links', () => {
  it.each([
    ['en', ''],
    ['vi', '/vi'],
    ['//example.org', ''],
  ])(
    'opens Web login for %s and returns contact requests locally',
    (locale, prefix) => {
      expect(signInUrl(locale)).toBe(`https://tuturuuu.com${prefix}/login`);
      const contact = new URL(signInUrl(locale, true));
      expect(contact.origin).toBe('https://tuturuuu.com');
      expect(contact.pathname).toBe(`${prefix}/login`);
      expect(contact.searchParams.get('returnUrl')).toBe(`${prefix}/contact`);
    }
  );
});
