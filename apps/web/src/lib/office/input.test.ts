import { describe, expect, it, vi } from 'vitest';
import { checkOfficeContentSize, officeBody, saveInput } from './input';
import { MAX_OFFICE_CONTENT_BYTES } from './limits';

vi.mock('next-intl/server', () => ({ getTranslations: vi.fn() }));

describe('Office content limits', () => {
  it('accepts the exact UTF-8 content limit and rejects one additional byte', () => {
    const fits = 'é'.repeat((MAX_OFFICE_CONTENT_BYTES - 2) / 2);
    expect(() => checkOfficeContentSize(fits)).not.toThrow();
    expect(() => checkOfficeContentSize(`${fits}X`)).toThrow(
      'payload_too_large'
    );
  });

  it('rejects over-budget body streams even without Content-Length', async () => {
    const body = new Blob(['{"content":"', 'a'.repeat(100), '"}']);
    const request = new Request('https://example.test', {
      method: 'PUT',
      body,
    });
    expect(request.headers.has('Content-Length')).toBe(false);
    await expect(officeBody(saveInput, request, 100)).rejects.toThrow(
      'payload_too_large'
    );
  });

  it.each(['{"content": 1e999}', '{"content":'])(
    'rejects invalid JSON payload %s',
    async (body) => {
      const request = new Request('https://example.test', {
        method: 'PUT',
        body,
      });
      await expect(officeBody(saveInput, request)).rejects.toThrow(
        'invalid_request'
      );
    }
  );

  it('accepts JSON null as content and requires the base revision', async () => {
    const request = (body: object) =>
      new Request('https://example.test', {
        method: 'PUT',
        body: JSON.stringify(body),
      });
    await expect(
      officeBody(
        saveInput,
        request({ content: null, content_schema_version: 1, base_revision: 1 })
      )
    ).resolves.toMatchObject({ content: null, base_revision: 1 });
    await expect(
      officeBody(
        saveInput,
        request({ content: null, content_schema_version: 1 })
      )
    ).rejects.toThrow('invalid_request');
  });
});
