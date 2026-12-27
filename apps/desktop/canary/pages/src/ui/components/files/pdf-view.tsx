import { ChevronDown, ChevronUp, Maximize, ZoomIn, ZoomOut } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { type ReactNode, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type Found, firstFrom, heightOf, type Laid, layOut, nearBy, PAGE_GAP, pageAt, type Spot, spotAt } from '../../files/pdf-layout';
import { SWITCHES } from '../../../switches';
import { PDF_LIMITS, type PdfAnswers, type PdfError } from '../../files/pdf-limits';
import { drawsPdf } from '../../files/pdf-frame';
import { PdfFailure, PdfReader } from '../../files/pdf-reader';
import { useI18n } from '../../i18n';
import { useTakesFocus } from '../../lib/take-focus';
import { piecesOf } from '../../../previews/passage';
import { PdfPage } from './pdf-page';
import { usePlace } from './place';

const STEP = 1.25;
const MOST = 5;
/** Wider pages are harder to read, not easier. */
const WIDEST = 880;
const WHY = { locked: 'files.pdfLocked', heavy: 'files.pdfHeavy', damaged: 'files.noShow', browser: 'files.pdfHere' } as const satisfies Record<PdfError | 'browser', string>;

type Opened = PdfAnswers['open'] & { reader: PdfReader };

/** A PDF as its pages. A worker without any way to the network draws them; what is written in the file is never run. */
export const PdfView = (props: PdfProps) => SWITCHES.pdfPages ? <Drawn {...props} /> : <NoPages words={props.words} />;

function NoPages({ words }: Pick<PdfProps, 'words'>) {
  const { t } = useI18n();
  return words || <div className="file-stage"><p role="status">{t('files.noShow')}</p></div>;
}

interface PdfProps {
  /** Its bytes, which nobody else may change. */
  load: () => Promise<ArrayBuffer>;
  name: string;
  /** What Lumen read, shown instead when the pages cannot be drawn. */
  words?: ReactNode;
}

function Drawn({ load, name, words }: PdfProps) {
  const { t } = useI18n();
  const [state, setState] = useState<Opened | { failed: PdfError | 'browser' }>();
  const first = useRef(load);
  useEffect(() => {
    let reader: PdfReader | undefined;
    let live = true;
    void (async () => {
      try {
        const draws = await drawsPdf();
        if (!live) return;
        if (!draws) return setState({ failed: 'browser' });
        reader = new PdfReader();
        const bytes = await first.current();
        const opened = live && await reader.open(bytes);
        if (!live || !opened) return;
        if (!opened.sizes.length) throw new PdfFailure('damaged');
        setState({ ...opened, reader });
      } catch (error) {
        // Nothing of it can be shown, so nothing of it is kept.
        reader?.close();
        if (live) setState({ failed: error instanceof PdfFailure ? error.reason : 'damaged' });
      }
    })();
    return () => { live = false; reader?.close(); };
  }, []);
  if (state && 'reader' in state) return <Pages opened={state} name={name} />;
  const why = state && t(WHY[state.failed]);
  if (state && words) return <>{words}<p role="status" className="text-muted-foreground text-xs">{why}</p></>;
  return <div className="file-stage"><p role={why ? 'status' : undefined}>{why}</p></div>;
}

function Pages({ opened: { reader, sizes, total }, name }: { opened: Opened; name: string }) {
  const { t, language } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [room, setRoom] = useState(0);
  const [zoom, setZoom] = useState(1);
  const laid = useMemo(() => layOut(sizes, Math.max(1, Math.round(Math.min(WIDEST, room - 2 * PAGE_GAP) * zoom))), [sizes, room, zoom]);
  const [seen, setSeen] = useState({ page: 0, near: [0, 0] as [number, number] });

  /** Somebody has moved, zoomed or searched. From then on nothing moves the pages but they themselves. */
  const moved = useRef(false);
  /** Where the pages were last put by this view and not by a hand. */
  const put = useRef(0);
  const scrollTo = (left: number, top: number) => {
    const view = box.current!;
    view.scrollTo(left, top);
    put.current = view.scrollTop;
  };
  /** What stays under the eyes when the pages change their size. */
  const kept = useRef<{ laid: Laid; spot: Spot; across: number }>(undefined);
  const look = () => {
    const view = box.current;
    if (!view || !room) return;
    const y = view.scrollTop + view.clientHeight / 3;
    kept.current = { laid, spot: spotAt(laid, y), across: (view.scrollLeft + view.clientWidth / 2) / view.scrollWidth };
    const page = view.scrollTop + view.clientHeight >= laid.height - 1 ? sizes.length - 1 : pageAt(laid, y);
    const near = nearBy(laid, view.scrollTop, view.clientHeight);
    setSeen((now) => now.page === page && now.near[0] === near[0] && now.near[1] === near[1] ? now : { page, near });
  };
  useLayoutEffect(() => {
    const view = box.current;
    if (!view) return;
    const measure = () => setRoom(view.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(view);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => {
    const view = box.current;
    const before = kept.current;
    if (view && before && before.laid !== laid) scrollTo(before.across * view.scrollWidth - view.clientWidth / 2, heightOf(laid, before.spot) - view.clientHeight / 3);
    look();
  }, [laid]);
  const zoomTo = (next: (now: number) => number) => {
    moved.current = true;
    setZoom((now) => Math.min(MOST, Math.max(1, next(now))));
  };
  const change = (by: number) => zoomTo((now) => now * by);
  const wheeled = useRef(change);
  wheeled.current = change;
  useEffect(() => {
    const view = box.current;
    if (!view) return;
    // React listens passively, and then the page behind would zoom.
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      wheeled.current(Math.exp(-Math.max(-50, Math.min(50, event.deltaY)) / 100));
    };
    view.addEventListener('wheel', wheel, { passive: false });
    return () => view.removeEventListener('wheel', wheel);
  }, []);

  useTakesFocus(box);
  const [text, setText] = useState(reader.text);
  useEffect(() => { reader.onText = () => setText(true); return () => { reader.onText = undefined; }; }, [reader]);
  useEffect(() => {
    const dialog = box.current?.closest<HTMLElement>('[role="dialog"]') ?? box.current?.parentElement;
    if (!dialog) return;
    const find = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'f') return;
      event.preventDefault();
      event.stopPropagation();
      field.current?.select();
    };
    dialog.addEventListener('keydown', find);
    return () => dialog.removeEventListener('keydown', find);
  }, []);

  const [query, setQuery] = useState('');
  const wanted = useDeferredValue(query.trim());
  const [found, setFound] = useState<Found[]>([]);
  const [searched, setSearched] = useState('');
  /** Pages that could not be read. Then "not found" would not be true. */
  const [unread, setUnread] = useState(0);
  /** The page a long search is at. */
  const [reading, setReading] = useState(0);
  const [at, setAt] = useState<number>();
  const page = useRef(0);
  page.current = seen.page;
  useEffect(() => {
    setFound([]);
    setAt(undefined);
    setSearched('');
    setUnread(0);
    setReading(0);
    if (!wanted) return;
    let live = true;
    const from = page.current + 1;
    // While somebody types, only the last word is looked for.
    const timer = setTimeout(async () => {
      const all: Found[] = [];
      let shown = false;
      let missed = 0;
      const start = performance.now();
      for (let number = 1; number <= sizes.length && live; number += 1) {
        const places = await reader.find(number, wanted).catch(() => undefined) ?? (missed += 1, []);
        if (!live) return;
        if (performance.now() - start > 1_000) setReading(number);
        for (const boxes of places) all.push({ page: number, boxes });
        const last = number === sizes.length;
        if (places.length || last) setFound([...all]);
        if (!shown && all.length && (last || all.at(-1)!.page >= from)) { shown = true; setAt(firstFrom(all, from)); }
      }
      if (live) { setSearched(wanted); setUnread(missed); setReading(0); }
    }, 200);
    return () => { live = false; clearTimeout(timer); };
  }, [wanted, reader, sizes]);
  // By its words, as the same place comes as a new object whenever the record is read again.
  const { text: words = '', typed = false } = usePlace() ?? {};
  /** The passage the file was opened for. A search takes its place. */
  const [cited, setCited] = useState<Found[]>([]);
  /** It was found after somebody had moved, so they decide whether to go there. */
  const [offered, setOffered] = useState(false);
  const before = useRef('');
  useEffect(() => {
    // Another passage was asked for. One that only comes late must not pull anybody away.
    if (words && before.current) moved.current = false;
    before.current = words || before.current;
  }, [words]);
  useEffect(() => {
    setCited([]);
    setOffered(false);
    if (!words) return;
    let live = true;
    void (async () => {
      const pieces = piecesOf({ text: words, typed });
      let best: Found[] = [];
      // The words of a passage follow each other, so the page with most of them is the one.
      for (let number = 1; number <= sizes.length && live; number += 1) {
        const all: Found[] = [];
        for (const piece of pieces) for (const boxes of (await reader.find(number, piece).catch(() => [])).slice(0, 1)) all.push({ page: number, boxes });
        if (all.length > best.length) best = all;
        if (best.length >= pieces.length * 0.6) break;
      }
      if (live) setCited(best);
    })();
    return () => { live = false; };
  }, [words, typed, reader, sizes]);
  const hits = useMemo(() => {
    const pages = new Map<number, Found['boxes'][]>();
    for (const hit of wanted ? found : cited) pages.set(hit.page, [...pages.get(hit.page) ?? [], hit.boxes]);
    return pages;
  }, [found, cited, wanted]);
  const current = at === undefined ? undefined : found[at];
  const middleOf = (hit: Found) => {
    const view = box.current!;
    const { top, height } = laid.pages[hit.page - 1]!;
    const [{ left, top: down, width }] = hit.boxes as [Found['boxes'][number]];
    const side = Math.max(PAGE_GAP, (view.clientWidth - laid.width) / 2);
    return { x: side + (left + width / 2) * laid.width, y: top + down * height };
  };
  const goTo = (hit: Found | undefined) => {
    const view = box.current;
    if (!view || !hit) return;
    const { x, y } = middleOf(hit);
    scrollTo(x - view.clientWidth / 2, y - view.clientHeight / 3);
  };
  const inSight = (hit: Found) => {
    const view = box.current!;
    const { x, y } = middleOf(hit);
    return y >= view.scrollTop && y < view.scrollTop + view.clientHeight && x >= view.scrollLeft && x < view.scrollLeft + view.clientWidth;
  };
  useEffect(() => goTo(current), [current]);
  useEffect(() => {
    const [first] = cited;
    if (first && moved.current) setOffered(!inSight(first));
    else goTo(first);
  }, [cited]);
  const step = (by: number) => {
    if (!found.length) return;
    const next = ((at ?? 0) + by + found.length) % found.length;
    if (next === at) goTo(current);
    setAt(next);
  };

  const number = (value: number) => value.toLocaleString(language);
  const count = !wanted ? '' : found.length ? `${number((at ?? 0) + 1)} / ${number(found.length)}` : searched === wanted && !unread ? t('files.notFound') : '';
  const notes = [text && t('files.pdfText'), unread > 0 && searched === wanted && t('files.notSearched', { n: number(unread) })].filter(Boolean).join(' ');
  return (
    <div className="file-stage pdf-stage">
      <div className="pdf-search" role="search">
        <Input ref={field} type="search" value={query} maxLength={200} aria-label={t('files.find')} placeholder={t('files.find')} className="h-8"
          onChange={(event) => { moved.current = true; setQuery(event.target.value); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') { event.preventDefault(); step(event.shiftKey ? -1 : 1); }
            if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); setQuery(''); }
          }} />
        <output aria-live="polite">{count}</output>
        {!count && reading > 0 && <span className="pdf-count" aria-hidden="true">{number(reading)} / {number(sizes.length)}</span>}
        <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('files.findBefore')} title={t('files.findBefore')} disabled={!found.length} onClick={() => step(-1)}><ChevronUp aria-hidden="true" /></Button>
        <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('files.findNext')} title={t('files.findNext')} disabled={!found.length} onClick={() => step(1)}><ChevronDown aria-hidden="true" /></Button>
      </div>
      <div ref={box} className="pdf-scroll" role="group" tabIndex={0} aria-label={t('files.pages', { name })} onScroll={() => {
        look();
        // A pixel can be lost when the pages are put somewhere.
        if (Math.abs(box.current!.scrollTop - put.current) > 2) moved.current = true;
        if (offered && inSight(cited[0]!)) setOffered(false);
      }}
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey) return;
          const by = event.key === '+' || event.key === '=' ? STEP : event.key === '-' ? 1 / STEP : undefined;
          if (by) change(by);
          else if (event.key === '0') zoomTo(() => 1);
          else return;
          event.preventDefault();
        }}>
        {room > 0 && laid.pages.map(({ height }, index) => (
          <PdfPage key={index} reader={reader} page={index + 1} total={total} width={laid.width} height={height} near={index >= seen.near[0] && index <= seen.near[1]}
            hits={hits.get(index + 1)} current={current?.page === index + 1 ? hits.get(index + 1)?.indexOf(current.boxes) : undefined} />
        ))}
        {total > sizes.length && <p className="pdf-rest">{t('files.pagesMost', { n: number(PDF_LIMITS.pages) })}</p>}
      </div>
      {notes && <p role="status" className="pdf-note">{notes}</p>}
      <div role="status" className="pdf-offer">
        {offered && !query && <Button type="button" size="sm" variant="outline" onClick={() => { goTo(cited[0]); setOffered(false); box.current?.focus({ preventScroll: true }); }}>{t('files.toPassage')}</Button>}
      </div>
      <div className="file-tools">
        <output aria-label={t('files.pageOf', { page: seen.page + 1, total })}>{number(seen.page + 1)} / {number(total)}</output>
        <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('files.zoomOut')} title={t('files.zoomOut')} disabled={zoom <= 1} onClick={() => change(1 / STEP)}><ZoomOut aria-hidden="true" /></Button>
        <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('files.zoomIn')} title={t('files.zoomIn')} disabled={zoom >= MOST} onClick={() => change(STEP)}><ZoomIn aria-hidden="true" /></Button>
        <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('files.fit')} title={t('files.fit')} disabled={zoom <= 1} onClick={() => zoomTo(() => 1)}><Maximize aria-hidden="true" /></Button>
      </div>
    </div>
  );
}
