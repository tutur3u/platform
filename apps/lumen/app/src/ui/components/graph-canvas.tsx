import { ArrowLeft, Maximize, Minus, Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type KeyboardEvent, type PointerEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { HistoricalEdge } from '../../data/relationship-history';
import { useI18n } from '../i18n';
import { collectionTone, type GraphLayout, type PlacedNode } from '../lib/graph-layout';
import {
  type Camera, constrain, HOME, type Marker, packAreas, projectAreas, projectEdges, shortLabel, visiblePath, zoomAt,
} from '../lib/graph-projection';
import { directLabel } from '../lib/graph-relationships';

type Point = { x: number; y: number };
type Step = { camera: Camera; key: string; name: string; fit: number };

export function GraphCanvas(props: {
  layout: GraphLayout;
  order: string[];
  names: Map<string, string>;
  matches: Set<string> | null;
  hover: string | null;
  onHover: (id: string | null) => void;
  onOpen: (node: PlacedNode, target?: SVGGElement) => void;
  label: string;
  resetLabel: string;
  untitled: string;
  edgeHistory?: HistoricalEdge[];
  suggestedLabel: (words: string[]) => string;
  directLabel: (label: string) => string;
  /** Saves a suggested connection as a direct link; absent while a past frame is shown. */
  onAccept?: (source: PlacedNode, target: PlacedNode) => void;
}) {
  const { layout, order, names, matches, hover, onHover, onOpen } = props;
  const { t } = useI18n();
  const svg = useRef<SVGSVGElement>(null);
  const help = useId();
  const grid = useId();
  const [size, setSize] = useState({ width: 800, height: 480 });
  const [view, setView] = useState({ layout, camera: HOME, path: [] as Step[] });
  const [highlight, setHighlight] = useState<string>();
  if (view.layout !== layout) {
    setView({ layout, camera: HOME, path: [] });
    setHighlight(undefined);
  }
  const { width, height } = size;
  const { tree, maxZoom } = useMemo(() => packAreas(layout.areas, width, height), [layout, width, height]);
  const camera = useMemo(() => constrain(view.camera, maxZoom), [view.camera, maxZoom]);
  const projection = useMemo(() => projectAreas(tree, camera, width, height), [tree, camera, width, height]);
  const position = projection.snap ?? camera;
  const path = visiblePath(tree, position, view.path);
  if (view.layout === layout && (path !== view.path || position.x !== view.camera.x ||
      position.y !== view.camera.y || position.zoom !== view.camera.zoom)) {
    setView({ layout, camera: position, path });
  }
  const saved = useMemo(() => projectEdges(layout.edges, projection, (edge) => edge.state), [layout, projection]);
  const proposed = useMemo(() => projectEdges(layout.suggested, projection), [layout, projection]);
  const active = projection.markers.find((item) => item.region.key === highlight ||
    (hover && projection.owner.get(hover) === item));
  const neighbours = new Set([active]);
  if (active) {
    for (const { a, b } of [...saved.lines, ...proposed.lines]) {
      if (a === active) neighbours.add(b);
      if (b === active) neighbours.add(a);
    }
  }
  const step = view.path.at(-1);
  function reset() {
    setView({ layout, camera: HOME, path: [] });
    setHighlight(undefined);
    onHover(null);
  }
  function back() {
    if (!step) return;
    setView({ layout, camera: step.camera, path: view.path.slice(0, -1) });
    requestAnimationFrame(() => svg.current?.querySelector<SVGGElement>(`[data-region="${step.key}"]`)?.focus());
  }
  function zoom(factor: number) {
    if (factor < 1 && step && camera.zoom <= step.fit) return back();
    const target = factor > 1 && active ? active : null;
    setView((prev) => ({
      ...prev, camera: zoomAt(prev.camera, factor, maxZoom, target ? target.x / width : 0.5, target ? target.y / height : 0.5),
    }));
  }
  function explore(marker: Marker, name: string, keyboard: boolean) {
    const region = marker.region;
    const next = constrain({ x: region.x, y: region.y, zoom: region.fit }, maxZoom);
    setView({ layout, camera: next, path: [...view.path, { camera, key: region.key, name, fit: region.fit }] });
    setHighlight(undefined);
    onHover(null);
    if (keyboard) requestAnimationFrame(() => svg.current?.querySelector<SVGGElement>(`[data-region^="${region.key}."]`)?.focus({ preventScroll: true }));
  }

  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width && entry.contentRect.height) {
        setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    function wheel(event: WheelEvent) {
      const box = element!.getBoundingClientRect();
      if (!box.width || !box.height || !event.deltaY) return;
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * (event.deltaMode === 0 ? 0.002 : 0.06));
      const x = (event.clientX - box.left) / box.width;
      const y = (event.clientY - box.top) / box.height;
      setView((prev) => {
        const next = zoomAt(prev.camera, factor, maxZoom, x, y);
        return { ...prev, camera: next };
      });
    }
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [maxZoom]);

  const pointers = useRef(new Map<number, Point>());
  const origin = useRef<Point>({ x: 0, y: 0 });
  const moved = useRef(false);
  function pointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
    const point = { x: event.clientX, y: event.clientY };
    if (!pointers.current.size) {
      origin.current = point;
      moved.current = false;
    } else moved.current = true;
    pointers.current.set(event.pointerId, point);
    // Retain the original button target for ordinary taps.
    (event.target as Element).setPointerCapture(event.pointerId);
  }
  function pointerMove(event: PointerEvent<SVGSVGElement>) {
    const points = pointers.current;
    const old = points.get(event.pointerId);
    if (!old) return;
    const point = { x: event.clientX, y: event.clientY };
    if (!moved.current && Math.hypot(point.x - origin.current.x, point.y - origin.current.y) < 5) return;
    moved.current = true;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    points.set(event.pointerId, point);
    const other = [...points.values()].find((item) => item !== point);
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const distance = (p: Point) => other ? Math.max(1, Math.hypot(p.x - other.x, p.y - other.y)) : 1;
    const factor = distance(point) / distance(old);
    const x = ((old.x + (other?.x ?? old.x)) / 2 - box.left) / box.width;
    const y = ((old.y + (other?.y ?? old.y)) / 2 - box.top) / box.height;
    const dx = (point.x - old.x) / box.width / (other ? 2 : 1);
    const dy = (point.y - old.y) / box.height / (other ? 2 : 1);
    setView((prev) => {
      const next = zoomAt(prev.camera, factor, maxZoom, x, y, dx, dy);
      return { ...prev, camera: next };
    });
  }
  function keyboard(event: KeyboardEvent<SVGSVGElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const direction: Record<string, Point> = {
      ArrowUp: { x: 0, y: 1 }, ArrowDown: { x: 0, y: -1 },
      ArrowLeft: { x: 1, y: 0 }, ArrowRight: { x: -1, y: 0 },
    };
    const pan = direction[event.key];
    if (event.key === '+' || event.key === '=') zoom(1.6);
    else if (event.key === '-') zoom(1 / 1.6);
    else if (event.key === 'Home') reset();
    else if (event.key === 'Escape' && step) back();
    else if (pan) setView((prev) => ({ ...prev, camera: zoomAt(prev.camera, 1, maxZoom, 0.5, 0.5, pan.x / 5, pan.y / 5) }));
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function linksLabel(count: number) {
    return count === 1 ? t('graph.areaLink') : t('graph.areaLinks', { n: count });
  }

  function recordOrArea(marker: Marker) {
    const { region } = marker;
    const { area } = region;
    const node = area.members[0]!;
    const group = area.members.length > 1;
    const count = area.members.length;
    const collection = !props.edgeHistory && area.collections.size === 1 ? names.get(node.collectionId) : undefined;
    const example = area.members.find((member) => member.title.trim())?.title;
    const last = area.members.at(-1)?.title;
    const range = example && last && last !== example ? t('graph.areaRange', { first: example, last }) : example;
    const name = group ? area.topic || range || collection || t('graph.areaFallback', { n: Number(region.key.split('.').at(-1)) + 1 })
      : node.title || props.untitled;
    const found = matches ? area.members.filter((item) => matches.has(item.id)).length : 0;
    const selected = marker === active;
    const dim = !selected && ((active && !neighbours.has(marker)) || (matches && !found));
    const changes = saved.internal.get(marker);
    const changeLabel = changes && t('graph.areaChanges', changes);
    const linkLabel = area.links ? linksLabel(area.links) : '';
    const suggested = area.suggestions ? t('graph.suggestedCount', { n: area.suggestions }) : '';
    const matchLabel = found === 1 ? t('graph.areaMatch') : found ? t('graph.areaMatches', { n: found }) : '';
    const detail = group ? matchLabel || changeLabel || linkLabel ||
      (area.suggestions ? suggested : collection && collection !== name ? collection : area.topic && example !== name ? example : '') : '';
    const label = group ? [t('graph.area', { name, n: count }), matchLabel, linkLabel, suggested, changeLabel, example !== name && example]
      .filter(Boolean).join(', ') : [name, collection].filter(Boolean).join(', ');
    const available = Math.max(18, Math.min(marker.width * 0.9 - 10, 240));
    const radius = group ? Math.max(12, Math.min(22 + Math.sqrt(count) * 1.5, marker.height * 0.23, marker.width * 0.23, 40))
      : Math.min(node.r + 3, marker.height * 0.21);
    const subtitle = marker.height >= 98 ? detail : undefined;
    const tone = collectionTone(order, node.collectionId);
    const titleSize = group && available > 110 ? 14 : 12;
    const heading = group && !area.topic && example && last && example !== last && available >= 125
      ? t('graph.areaRange', {
          first: shortLabel(example, available / 2 - titleSize, titleSize),
          last: shortLabel(last, available / 2 - titleSize, titleSize),
        })
      : shortLabel(name, available, titleSize);
    function activate(element: SVGGElement, keyboard: boolean) {
      if (group) explore(marker, name, keyboard);
      else onOpen(node, element);
    }
    const arc = new Map<string, number>();
    for (const [id, amount] of area.collections) {
      const color = collectionTone(order, id);
      arc.set(color, (arc.get(color) ?? 0) + amount);
    }
    let offset = 0;
    return (
      <g key={region.key} data-region={region.key} data-area={group ? '' : undefined} data-node={group ? undefined : ''}
        role="button" tabIndex={0} aria-label={label} aria-haspopup={group ? undefined : 'dialog'}
        transform={`translate(${marker.x} ${marker.y})`} opacity={dim ? 0.32 : 1}
        className="cursor-pointer outline-none transition-opacity focus-visible:[&>circle:first-of-type]:stroke-ring"
        onPointerEnter={(event) => {
          if (event.pointerType === 'touch') return;
          if (group) setHighlight(region.key);
          else onHover(node.id);
        }}
        onPointerLeave={() => { setHighlight(undefined); onHover(null); }}
        onFocus={() => { if (group) setHighlight(region.key); else onHover(node.id); }}
        onBlur={() => { setHighlight(undefined); onHover(null); }}
        onClick={(event) => activate(event.currentTarget, !event.detail)}
        onKeyDown={(event) => {
          if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            event.stopPropagation();
            activate(event.currentTarget, true);
          }
        }}>
        <title>{label}</title>
        <circle r={radius + 6} fill={tone} fillOpacity={selected || found ? 0.24 : 0.1}
          stroke={selected || found ? 'var(--ring)' : 'transparent'} strokeWidth={2} />
        {group && marker.height >= 118 && count <= 24 && area.members.map((member, index) => {
          const angle = Math.PI * (0.71 + 1.58 * index / (count - 1));
          const orbit = radius + 11 + index % 2 * 3;
          return <circle key={member.id} cx={Math.cos(angle) * orbit} cy={Math.sin(angle) * orbit}
            r={matches?.has(member.id) ? 4 : 2.5} fill={collectionTone(order, member.collectionId)} />;
        })}
        {group ? (
          <>
            <circle r={radius} className="fill-card" />
            <circle r={radius} fill={tone} fillOpacity={0.09} />
            {[...arc].map(([color, amount]) => {
              const start = offset;
              const length = amount / count * 100;
              offset += length;
              return <circle key={color} r={radius} fill="none" stroke={color} strokeWidth={3}
                pathLength={100} strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={-start} transform="rotate(-90)" />;
            })}
            <text textAnchor="middle" dominantBaseline="central" fontSize={Math.min(24, radius * 0.88, radius * 2.4 / String(count).length)}
              className="fill-foreground font-bold tabular-nums">{count}</text>
          </>
        ) : <circle r={radius} fill={tone} className="stroke-card" strokeWidth={1.5} />}
        <rect x={-22} y={-22} width={44} height={44} fill="transparent" />
        <text y={radius + 20} textAnchor="middle" fontSize={titleSize} className="fill-foreground stroke-card font-semibold"
          strokeWidth={4} paintOrder="stroke">{heading}</text>
        {subtitle && <text y={radius + 36} textAnchor="middle" fontSize={11} className="fill-muted-foreground stroke-card"
          strokeWidth={3} paintOrder="stroke">{shortLabel(subtitle, available, 11)}</text>}
      </g>
    );
  }

  return (
    <div className="relative min-h-96 flex-1 overflow-hidden rounded-lg border bg-card">
      <span id={help} className="sr-only">{t('graph.areaHelp')}</span>
      <div className="absolute inset-x-0 top-0 bottom-14">
        <svg ref={svg} role="group" tabIndex={0} aria-label={props.label} aria-describedby={help}
          className="size-full touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          viewBox={`0 0 ${width} ${height}`}
          onPointerDown={pointerDown} onPointerMove={pointerMove}
          onPointerUp={(event) => pointers.current.delete(event.pointerId)}
          onPointerCancel={(event) => pointers.current.delete(event.pointerId)}
          onLostPointerCapture={(event) => { if (event.target === event.currentTarget) pointers.current.delete(event.pointerId); }}
          onKeyDown={keyboard}
          onClickCapture={(event) => {
            if (moved.current && event.detail) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}>
          <defs>
            <pattern id={grid} width={24} height={24} patternUnits="userSpaceOnUse">
              <circle cx={12} cy={12} r={0.85} className="fill-muted-foreground" opacity={0.16} />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${grid})`} className="cursor-grab active:cursor-grabbing" />
          <g className="stroke-muted-foreground" data-graph-suggested="">
            {proposed.lines.map(({ a, b, edge, count }, index) => {
              const lit = active === a || active === b;
              const individual = !a.region.children.length && !b.region.children.length;
              const interactive = individual && props.onAccept && projection.markers.includes(a) && projection.markers.includes(b);
              const description = interactive ? props.suggestedLabel(edge.words) : t('graph.suggestedCount', { n: count });
              const endpoints = { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
              return (
                <g key={index}>
                  <line {...endpoints} strokeDasharray="3 5" strokeOpacity={active && !lit ? 0.18 : lit ? 0.95 : 0.6}
                    strokeWidth={lit ? 2 : 1.25}><title>{description}</title></line>
                  {interactive && (
                    <line {...endpoints} data-suggestion="" role="button" tabIndex={0}
                      aria-label={`${edge.source.title || props.untitled}, ${edge.target.title || props.untitled}. ${description}`}
                      stroke="transparent" strokeWidth={14} className="cursor-pointer outline-none focus-visible:stroke-ring focus-visible:stroke-2"
                      onClick={() => props.onAccept?.(edge.source, edge.target)}
                      onKeyDown={(event) => {
                        if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) {
                          event.preventDefault();
                          event.stopPropagation();
                          props.onAccept?.(edge.source, edge.target);
                        }
                      }}>
                      <title>{description}</title>
                    </line>
                  )}
                </g>
              );
            })}
          </g>
          <g className="stroke-foreground">
            {saved.lines.map(({ a, b, edge, count, change }, index) => {
              const lit = active === a || active === b;
              const direct = directLabel(edge.field);
              const description = count === 1 && direct !== null ? props.directLabel(direct) : linksLabel(count);
              const label = change ? [description, t('graph.areaChanges', {
                added: change === 'added' ? count : 0, removed: change === 'removed' ? count : 0,
              })].join(', ') : description;
              return (
                <line key={index} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                  className={change === 'added' ? 'stroke-success' : change === 'removed' ? 'stroke-destructive' : undefined}
                  strokeDasharray={change === 'removed' ? '4 3' : undefined}
                  strokeOpacity={active && !lit ? 0.16 : lit || change ? 0.9 : 0.45}
                  strokeWidth={(lit ? 2 : 1.25) + Math.min(2, Math.log2(count) / 2)}>
                  <title>{label}</title>
                </line>
              );
            })}
          </g>
          {projection.markers.map(recordOrArea)}
        </svg>
      </div>
      <div className="absolute inset-x-2 bottom-2 flex items-center justify-end gap-2">
        {step && (
          <Button type="button" variant="ghost" size="sm" onClick={back} title={t('chat.back')}
            aria-label={t('chat.back')} className="mr-auto min-w-0">
            <ArrowLeft aria-hidden="true" /><span className="truncate">{step.name}</span>
          </Button>
        )}
        <div role="group" aria-label={t('graph.zoomControls')} title={t('graph.areaHelp')} data-slot="floating-bar"
          className="flex shrink-0 items-center gap-(--bar-gap) rounded-(--radius-bar) bg-background p-(--bar-padding) shadow-elevation-2 ring-1 ring-border">
          <Button type="button" variant="ghost" size="icon" aria-label={t('graph.zoomOut')} title={t('graph.zoomOut')}
            disabled={camera.zoom <= 1} onClick={() => zoom(1 / 1.6)}><Minus aria-hidden="true" /></Button>
          <span className="min-w-12 text-center font-medium text-xs tabular-nums">{Math.round(camera.zoom * 100)}%</span>
          <Button type="button" variant="ghost" size="icon" aria-label={t('graph.zoomIn')} title={t('graph.zoomIn')}
            disabled={camera.zoom >= maxZoom} onClick={() => zoom(1.6)}><Plus aria-hidden="true" /></Button>
          <span aria-hidden="true" className="h-5 w-px bg-border" />
          <Button type="button" variant="ghost" size="icon" aria-label={props.resetLabel} title={props.resetLabel}
            onClick={reset}><Maximize aria-hidden="true" /></Button>
        </div>
      </div>
    </div>
  );
}
