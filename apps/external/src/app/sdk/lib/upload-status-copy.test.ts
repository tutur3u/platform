import { afterEach, expect, it, vi } from 'vitest';
import { uploadFile } from './api';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['en-US', 'Uploading diagram.png...'],
  ['vi-VN', 'Đang tải diagram.png lên...'],
])('reports upload progress in %s', async (language, expected) => {
  vi.stubGlobal('navigator', { language });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ ok: true }))
  );
  const onProgress = vi.fn();

  await uploadFile(new File(['fixture'], 'diagram.png'), 'folder', onProgress);

  expect(onProgress).toHaveBeenCalledExactlyOnceWith(expected);
});
