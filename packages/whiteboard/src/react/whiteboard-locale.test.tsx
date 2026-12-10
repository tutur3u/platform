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

it('keeps the canvas path implementation available for deferred Excalidraw rendering', () => {
  const path = new Path2D();
  path.moveTo(0, 0);
  path.bezierCurveTo(0, 0, 1, 1, 2, 2);
  path.closePath();
  const ctx = document.createElement('canvas').getContext('2d');
  expect(ctx).toBeTruthy();
  ctx!.stroke(path);
  expect(ctx!.measureText('Bảng').width).toBeGreaterThan(0);
});
