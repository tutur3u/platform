import { memo, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import type { PdfError, Place } from '../../files/pdf-limits';
import { PdfFailure, type PdfReader } from '../../files/pdf-reader';

const NONE: readonly Place[][] = [];

/** One page: a sheet of its final size from the start, then its drawing, and over it the words that were found. */
export const PdfPage = memo(function PdfPage({ reader, page, total, width, height, near, hits = NONE, current }: {
  reader: PdfReader;
  /** Counted from 1. */
  page: number;
  total: number;
  width: number;
  height: number;
  /** Drawn only while it is close to what is in sight, so a long file does not fill the memory. */
  near: boolean;
  hits?: readonly Place[][];
  /** The one that was jumped to. */
  current?: number;
}) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<PdfError | 'left'>();
  useEffect(() => {
    if (!near) return;
    let live = true;
    // A page that is only scrolled past is not drawn.
    const timer = setTimeout(() => {
      reader.draw(page, Math.round(width * Math.min(3, window.devicePixelRatio || 1))).then(({ picture, left }) => {
        const sheet = canvas.current;
        if (!live || !sheet) return picture.close();
        sheet.width = picture.width;
        sheet.height = picture.height;
        sheet.getContext('bitmaprenderer')?.transferFromImageBitmap(picture);
        setState(left ? 'left' : undefined);
      }, (error) => { if (live) setState(error instanceof PdfFailure ? error.reason : 'damaged'); });
    }, 60);
    return () => { live = false; clearTimeout(timer); };
  }, [reader, page, width, near]);
  // A drawn page takes up to 64 MB, and the browser keeps it for a while unless it is told.
  useEffect(() => {
    const sheet = canvas.current;
    return () => { if (sheet) sheet.width = sheet.height = 0; };
  }, [near]);
  return (
    <div className="pdf-page" role="img" aria-label={t('files.pageOf', { page, total })}>
      <svg width={width} height={height} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
        {hits.flatMap((boxes, hit) => boxes.map((box, line) => (
          <rect key={`${hit}-${line}`} x={box.left} y={box.top} width={box.width} height={box.height} data-current={hit === current || undefined} />
        )))}
      </svg>
      {near && <canvas ref={canvas} width={1} height={1} aria-hidden="true" />}
      {state && <p data-left={state === 'left' || undefined}>{t(state === 'left' ? 'files.pageLeft' : state === 'heavy' ? 'files.pageHeavy' : 'files.pageFailed')}</p>}
    </div>
  );
});
