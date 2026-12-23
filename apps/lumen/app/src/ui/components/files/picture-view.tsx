import { Maximize, ZoomIn, ZoomOut } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { useTakesFocus } from '../../lib/take-focus';

const STEP = 1.25;
const MOST = 8;

/** A picture in a box of one height. It starts whole; buttons, keys, a pinch or the wheel with Control zoom it, and dragging moves it. */
export function PictureView({ src, alt }: { src: string; alt: string }) {
  const { t, language } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>();
  /** Absent while the picture fits its box. */
  const [scale, setScale] = useState<number>();
  /** What stays in the middle when the size changes, in parts of the picture. */
  const middle = useRef({ x: 0.5, y: 0.5 });
  const from = useRef<{ x: number; y: number; left: number; top: number }>(undefined);

  const fitted = () => {
    const view = box.current;
    return view && size ? Math.min(1, view.clientWidth / size.width, view.clientHeight / size.height) : 1;
  };
  const zoom = (by: number) => {
    const view = box.current;
    if (!view || !size) return;
    const [least, now] = [fitted(), scale ?? fitted()];
    middle.current = scale ? { x: (view.scrollLeft + view.clientWidth / 2) / view.scrollWidth, y: (view.scrollTop + view.clientHeight / 2) / view.scrollHeight } : { x: 0.5, y: 0.5 };
    const next = Math.min(Math.max(MOST, least), now * by);
    setScale(next <= least * 1.001 && by < 1 ? undefined : next);
  };
  useLayoutEffect(() => {
    const view = box.current;
    if (!view || !scale) return;
    view.scrollTo(middle.current.x * view.scrollWidth - view.clientWidth / 2, middle.current.y * view.scrollHeight - view.clientHeight / 2);
  }, [scale]);
  const latest = useRef(zoom);
  latest.current = zoom;
  useEffect(() => {
    const view = box.current;
    if (!view) return;
    // React listens passively, and then the page behind would zoom.
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      latest.current(Math.exp(-Math.max(-50, Math.min(50, event.deltaY)) / 100));
    };
    view.addEventListener('wheel', wheel, { passive: false });
    return () => view.removeEventListener('wheel', wheel);
  }, []);
  useTakesFocus(box);
  const end = () => { from.current = undefined; box.current?.removeAttribute('data-dragged'); };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const start = from.current;
    if (start) event.currentTarget.scrollTo(start.left - event.clientX + start.x, start.top - event.clientY + start.y);
  };
  return (
    <div className="file-stage">
      <div ref={box} className="file-stage-scroll" role="group" tabIndex={0} aria-label={t('files.picture')} data-fit={scale ? undefined : ''}
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey) return;
          const by = event.key === '+' || event.key === '=' ? STEP : event.key === '-' ? 1 / STEP : undefined;
          if (by) zoom(by);
          else if (event.key === '0') setScale(undefined);
          else return;
          event.preventDefault();
        }}
        onDoubleClick={() => scale ? setScale(undefined) : zoom(Math.max(2, 1 / fitted()))}
        onPointerDown={(event) => {
          // A finger scrolls by itself.
          if (!scale || event.pointerType !== 'mouse' || event.button) return;
          const { scrollLeft, scrollTop } = event.currentTarget;
          from.current = { x: event.clientX, y: event.clientY, left: scrollLeft, top: scrollTop };
          event.currentTarget.setPointerCapture(event.pointerId);
          event.currentTarget.setAttribute('data-dragged', '');
        }}
        onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <img src={src} alt={alt} draggable={false} onLoad={({ currentTarget }) => setSize({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
          {...(scale && size ? { width: Math.round(size.width * scale), height: Math.round(size.height * scale) } : {})} />
      </div>
      <div className="file-tools">
        <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('files.zoomOut')} title={t('files.zoomOut')} disabled={!scale} onClick={() => zoom(1 / STEP)}><ZoomOut aria-hidden="true" /></Button>
        <output>{(scale ?? (size ? fitted() : 1)).toLocaleString(language, { style: 'percent' })}</output>
        <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('files.zoomIn')} title={t('files.zoomIn')} disabled={(scale ?? 0) >= MOST} onClick={() => zoom(STEP)}><ZoomIn aria-hidden="true" /></Button>
        <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('files.fit')} title={t('files.fit')} disabled={!scale} onClick={() => setScale(undefined)}><Maximize aria-hidden="true" /></Button>
      </div>
    </div>
  );
}
