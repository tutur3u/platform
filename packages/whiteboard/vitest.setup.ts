import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Excalidraw schedules drawing after unmount. Keep jsdom's drawing APIs
// available for the entire test environment, including deferred callbacks.
class CanvasPath {
  addPath() {}
  arc() {}
  arcTo() {}
  bezierCurveTo() {}
  closePath() {}
  ellipse() {}
  lineTo() {}
  moveTo() {}
  quadraticCurveTo() {}
  rect() {}
  roundRect() {}
}
if (typeof HTMLCanvasElement !== 'undefined') {
  Object.defineProperty(globalThis, 'Path2D', {
    configurable: true,
    value: CanvasPath,
  });
  const contexts = new WeakMap<HTMLCanvasElement, object>();
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value(this: HTMLCanvasElement, kind: string) {
      if (kind !== '2d') return null;
      let ctx = contexts.get(this);
      if (!ctx) {
        ctx = new Proxy(
          {
            canvas: this,
            measureText: (text: string) => ({
              width: text.length * 7,
              actualBoundingBoxAscent: 8,
              actualBoundingBoxDescent: 2,
            }),
            getLineDash: () => [],
            createLinearGradient: () => ({ addColorStop() {} }),
            createRadialGradient: () => ({ addColorStop() {} }),
          },
          {
            get(target, name) {
              return Reflect.get(target, name) ?? (() => {});
            },
          }
        );
        contexts.set(this, ctx);
      }
      return ctx;
    },
  });
}

afterEach(cleanup);
