import { type KeyboardEvent, type PointerEvent, useRef } from 'react';
import { useI18n } from '../i18n';
import type { useWindowSize } from '../lib/window-size';

const STEP = 32;
type Edge = 'width' | 'height' | 'both';

/** The left and top edges of the small window, which sits in the lower right corner. Docked, only its width changes. */
export function WindowHandles({ size, viewport, resize }: ReturnType<typeof useWindowSize>) {
  const { t } = useI18n();
  const start = useRef<{ x: number; y: number; width: number; height: number } | undefined>(undefined);
  const handle = (edge: Edge) => {
    const sizeAt = (event: PointerEvent) => {
      const from = start.current!;
      return {
        ...(edge === 'height' ? {} : { width: from.width + from.x - event.clientX }),
        ...(edge === 'width' ? {} : { height: from.height + from.y - event.clientY }),
      };
    };
    const drop = (event: PointerEvent) => { if (start.current) resize(sizeAt(event)); start.current = undefined; };
    return {
      'data-edge': edge,
      className: 'chat-window-edge',
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const box = event.currentTarget.parentElement!.getBoundingClientRect();
        start.current = { x: event.clientX, y: event.clientY, width: box.width, height: box.height };
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => { if (start.current) resize(sizeAt(event), false); },
      onPointerUp: drop,
      onPointerCancel: drop,
    };
  };
  const keys = (edge: 'width' | 'height') => (event: KeyboardEvent<HTMLElement>) => {
    const [more, less] = edge === 'width' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const step = event.key === more ? STEP : event.key === less ? -STEP : 0;
    if (!step) return;
    event.preventDefault();
    const box = event.currentTarget.parentElement!.getBoundingClientRect();
    resize({ [edge]: box[edge] + step });
  };
  return (
    <>
      <div {...handle('width')} role="separator" tabIndex={0} aria-orientation="vertical" aria-label={t('conversation.window.width')} title={t('conversation.window.width')}
        aria-valuenow={size.width} aria-valuemin={340} aria-valuemax={viewport.width} onKeyDown={keys('width')} />
      {!size.docked && <>
        <div {...handle('height')} role="separator" tabIndex={0} aria-orientation="horizontal" aria-label={t('conversation.window.height')} title={t('conversation.window.height')}
          aria-valuenow={size.height ?? 0} aria-valuemin={320} aria-valuemax={viewport.height} aria-valuetext={size.height ? undefined : t('conversation.window.auto')} onKeyDown={keys('height')} />
        <div {...handle('both')} aria-hidden="true" />
      </>}
    </>
  );
}
