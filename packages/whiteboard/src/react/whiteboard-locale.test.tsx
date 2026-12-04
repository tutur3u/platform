import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WhiteboardEditor } from './whiteboard-editor';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('loads the Vietnamese tools without changing the document language', async () => {
  const html = document.documentElement;
  const original = html.getAttribute('lang');
  const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  try {
    html.lang = 'vi';
    expect(html.lang).toBe('vi');
    vi.stubGlobal('Path2D', class {});
    vi.stubGlobal('FontFace', class {});
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        check: () => true,
        has: () => true,
      }),
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        new Proxy(
          { measureText: () => ({ width: 10 }) },
          {
            get: (target, name) => Reflect.get(target, name) ?? (() => {}),
          }
        ) as unknown as CanvasRenderingContext2D
    );
    const { unmount } = render(<WhiteboardEditor locale="vi" theme="light" />);
    expect(
      await screen.findByTitle('Công cụ khác', undefined, { timeout: 10000 })
    ).toBeTruthy();
    for (const label of ['Lựa chọn', 'Hình chữ nhật', 'Vẽ', 'Văn bản']) {
      expect(screen.getByRole('radio', { name: label })).toBeTruthy();
    }
    expect(html.lang).toBe('vi');
    unmount();
    expect(html.lang).toBe('vi');
  } finally {
    if (originalFonts) Object.defineProperty(document, 'fonts', originalFonts);
    else Reflect.deleteProperty(document, 'fonts');
    if (original === null) html.removeAttribute('lang');
    else html.lang = original;
  }
});
