import { describe, expect, it } from 'vitest';
import { GET } from './route';

const visit = (locale: string, search = '') =>
  GET(new Request(`https://origin.invalid/home/new${search}`), {
    params: Promise.resolve({ locale }),
  });

describe('/home/new', () => {
  it.each([
    ['en', '', '/?no-redirect=1'],
    ['vi', '', '/vi?no-redirect=1'],
    ['en', '?lang=vi', '/vi?no-redirect=1'],
    ['vi', '?lang=en', '/en?no-redirect=1'],
    ['en', '?lang=%3Cscript%3E', '/?no-redirect=1'],
  ])('sends %s%s to the landing page', async (locale, search, location) => {
    const response = await visit(locale, search);
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(location);
  });
});
