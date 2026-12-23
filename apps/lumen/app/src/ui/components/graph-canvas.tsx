import { Maximize, Minus, Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { type KeyboardEvent, type PointerEvent, type ReactNode, useCallback, type Ref, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useI18n } from '../i18n';
import {
  bubbleRadius, type Camera, drawnRadius, fitUnder, fitWhole, frameFocus, isCollapsed, moveCamera, pick, project, step, type Target, targetKey, zoomRange,
} from '../lib/graph-camera';
import { clearRooms, frameInRooms, intoRooms, middleOf, type Room } from '../lib/graph-room';
import { drawGraph, type Ink, readInk } from '../lib/graph-draw';
import { type GroupTitle } from '../lib/graph-arrange';
import { readGlyph } from '../lib/graph-glyphs';
import {
  type GraphLayout, type GraphPart, layoutAspect, layoutGraph, layoutWidth, type LayoutOptions, type PlacedGroup, type PlacedNode, showPart, type SuggestedEdge,
} from '../lib/graph-layout';
import { useFade, useGlide, useMorph } from '../lib/graph-motion';
import { chatOver, touchMap } from '../graph-ask';
import type { Collection, Graph } from '../types';
import { CollectionIcon } from './collection-icon';
import { GraphOverview } from './graph-overview';
import { tip } from './graph-row';
import { GraphTooltip } from './graph-tooltip';

/** How long a press of a zoom button takes, in milliseconds. */
const QUICK = 180;
/** The height a row of bars takes at the top, in pixels, and the width from which two bars share a row. */
const BAR = 52;
const SHARED = 656;
/** Where the map is: no camera while it still shows everything, or everything in focus. `own` once the person moved it. */
export interface MapView { camera?: Camera; own: boolean }
const NO_SUGGESTIONS: SuggestedEdge[] = [];
type Point = { x: number; y: number };
const ARROWS: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

/** Every record as a point near the ones it links to, with details on hover or keyboard focus. */
export function GraphCanvas({ graph, linkedOnly, projects, order, collections, matches = null, part, view = '', focus = null, lit, back, position: place, selected, parts, jump, fullscreen, row, arrangement = 'groups', suggestions = NO_SUGGESTIONS, titleOf, live = false, onOpen, onFocus, embedded, fill = false, className, children, types }: {
  graph: Graph;
  order: string[];
  collections: Collection[];
  matches?: Set<string> | null;
  /** What the filters leave. A new `view` shows all of it again. */
  part?: GraphPart | null;
  view?: string;
  /** The records in focus; the rest is faded. */
  focus?: Set<string> | null;
  /** An answer or the address put them in focus. Each new object goes there again, or with `hold` stays where the map is. */
  lit?: { hold: boolean; alone: boolean };
  /** A view to return to. Each new object is one return. */
  back?: { camera?: Camera };
  position?: Ref<() => MapView>;
  selected?: string;
  /** What is part of the chosen one, highlighted with it. */
  parts?: ReadonlySet<string> | null;
  /** A record to go to. Each new object is one jump. */
  jump?: { id: string };
  /** Fills the window: the picture and the view stay as they were. */
  fullscreen?: boolean;
  /** The page has a row of its own over the top edge, and this is what it shows. The map and what floats on it keep clear of it. */
  row?: string;
  onOpen: (node: PlacedNode) => void;
  /** Links a model suggested, drawn apart from the saved ones. */
  suggestions?: SuggestedEdge[];
  /** The name of a box that no record names. */
  titleOf?: (title: GroupTitle) => string;
  /** The records are as they are now, so their text can be looked up. */
  live?: boolean;
  /** Focus on what is within some steps of a record; 0 shows everything again. */
  onFocus?: (node: PlacedNode | undefined, steps: number) => void;
  /** Part of a page that scrolls: a plain scroll moves the page, and a pinch or a modifier zooms. */
  embedded?: boolean;
  /** A few records take all of the space. When this changes, the map is made for its new place and shown whole. */
  fill?: boolean;
  className?: string;
  /** Controls over the top left corner. */
  children?: ReactNode;
  /** The types, over the top right corner. The map keeps clear of them. */
  types?: ReactNode;
} & Omit<LayoutOptions, 'aspect'>) {
  const { t, optionLabel } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const help = useId();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [ink, setInk] = useState<Ink>();
  // Full screen changes the room, not the picture, so every record stays where it was.
  const [{ aspect, width: wide }, setShape] = useState({ aspect: 0, width: 0 });
  const filling = useRef(fullscreen);
  useLayoutEffect(() => { filling.current = fullscreen; }, [fullscreen]);
  const [placed, fills] = [useRef(fill), useRef(fill)];
  useLayoutEffect(() => { fills.current = fill; }, [fill]);
  const [filled, setFilled] = useState(fill);
  const top = types || row !== undefined ? BAR : 0;
  const focusTop = row !== undefined ? BAR * 2 : types && size.width < SHARED ? BAR * 2 : BAR;
  const whole = useMemo(() => aspect ? layoutGraph(graph, { linkedOnly, projects, aspect, width: wide, arrangement }) : undefined,
    [graph, linkedOnly, projects, aspect, wide, arrangement]);
  const settled = useMemo(() => whole && part ? showPart(whole, part) : whole, [whole, part]);
  const layout = useMorph(settled, arrangement);
  const suggested = useMemo(() => {
    const byId = new Map(suggestions.length ? layout?.nodes.map((node) => [node.id, node]) : []);
    return suggestions.flatMap(({ source, target }) => {
      const [a, b] = [byId.get(source), byId.get(target)];
      return a && b && a !== b ? [{ source: a, target: b }] : [];
    });
  }, [layout, suggestions]);
  const groupName = useCallback((group: PlacedGroup) => (group.title && titleOf?.(group.title)) || group.anchor.title.trim() || t('records.untitled'), [titleOf, t]);
  // The icons of the types, read from the ones on the page.
  const icons = useRef<HTMLDivElement>(null);
  const [glyphs, setGlyphs] = useState<ReadonlyMap<string, Path2D>>(new Map());
  const icon = collections.map((item) => `${item.id} ${item.icon ?? item.kind}`).join();
  useLayoutEffect(() => {
    setGlyphs(new Map([...icons.current?.children ?? []].flatMap((item) => item.firstElementChild ? [[item.getAttribute('data-type')!, readGlyph(item.firstElementChild)] as const] : [])));
  }, [icon]);
  const near = useMemo(() => {
    const map = new Map<string, Set<string>>();
    const add = (a: string, b: string) => map.set(a, (map.get(a) ?? new Set()).add(b));
    for (const { source, target } of layout?.edges ?? []) { add(source.id, target.id); add(target.id, source.id); }
    // A chosen organization lights up with all of its parts, also those of its parts.
    if (selected) for (const id of parts ?? []) add(selected, id);
    return map;
  }, [layout, selected, parts]);
  const fit = useMemo(() => settled && fitWhole(settled, size, top, fill), [settled, size, top, fill]);
  const [rooms, setRooms] = useState<Room[]>();
  const inFocus = focus ? [...focus].join() : '';
  const freeRooms = (alone?: boolean) => { const map = box.current?.getBoundingClientRect(); return map ? clearRooms(map, alone ? undefined : chatOver()) : []; };
  // Read when something new comes into focus, so a chat opened or moved later does not pull the map along.
  useLayoutEffect(() => { setRooms(inFocus && size.width ? freeRooms(lit?.alone) : undefined); }, [lit, inFocus, size]); // eslint-disable-line react-hooks/exhaustive-deps
  const around = useMemo(() => (focus && settled && fit && ((rooms && frameInRooms(settled, focus, size, fit, focusTop, rooms)) || frameFocus(settled, focus, size, fit, focusTop))) || { view: fit, hideLoose: false, loose: false },
    [focus, rooms, settled, size, fit, focusTop]);
  const { view: home, hideLoose } = around;
  // Until someone moves it, the view keeps the whole graph in sight, or everything in focus.
  const [moved, setMoved] = useState<Camera>();
  const [active, setActive] = useState<Target>();
  const [details, setDetails] = useState('');
  const [spoken, setSpoken] = useState('');
  const shape = `${graph.nodes.length} ${linkedOnly} ${aspect} ${wide} ${view} ${arrangement}`;
  const [seen, setSeen] = useState(shape);
  const reshaped = seen !== shape;
  if (reshaped) {
    setSeen(shape);
    setMoved(undefined);
    setActive(undefined);
  }
  if (filled !== fill) {
    setFilled(fill);
    setMoved(undefined);
  }
  const goal = moved ?? home;
  const camera = useGlide(goal, `${size.width} ${size.height} ${aspect} ${wide}`);
  const { faded, fade } = useFade(focus);
  // Bubbles would leave out highlighted records without links, so those are always points.
  const collapsed = Boolean(camera && fit && !around.loose && !(lit && focus) && isCollapsed(camera, fit));
  // A refresh of the graph makes new points; the highlighted one is found again by its id.
  const current = useMemo((): Target | undefined => {
    if (!layout || !active) return undefined;
    if (active.kind === 'node') {
      const node = collapsed ? undefined : layout.nodes.find((item) => item.id === active.node.id);
      return node && { kind: 'node', node };
    }
    if (!collapsed) return undefined;
    if (active.kind === 'loose') return layout.loose && active;
    const group = layout.groups.find((item) => item.anchor.id === active.group.anchor.id);
    return group && { kind: 'group', group };
  }, [active, layout, collapsed]);

  // While someone is looking at a part of it, a panel beside the graph changes the room but not the picture.
  const busy = useRef(false);
  useLayoutEffect(() => { busy.current = Boolean(focus || selected || moved); }, [focus, selected, moved]);
  const room = `${size.width} ${size.height}`;
  const [lastRoom, setLastRoom] = useState(room);
  if (lastRoom !== room) {
    setLastRoom(room);
    // The chosen record stays in sight when the room gets smaller, unless someone had already moved away from it.
    const node = moved && selected ? settled?.nodes.find((item) => item.id === selected) : undefined;
    const [width = 0, height = 0] = lastRoom.split(' ').map(Number);
    if (node && moved && Math.abs(node.x - moved.x) * moved.scale < width / 2 && Math.abs(node.y - moved.y) * moved.scale < height / 2) {
      const reach = (length: number) => Math.max(0, (length / 2 - 60) / moved.scale);
      const near = (at: number, middle: number, most: number) => Math.max(at - most, Math.min(at + most, middle));
      const [x, y] = [near(node.x, moved.x, reach(size.width)), near(node.y, moved.y, reach(size.height))];
      if (x !== moved.x || y !== moved.y) setMoved({ x, y, scale: moved.scale });
    }
  }

  // A new link can move the chosen record to another group. The view goes with it, so it stays where it was on the screen.
  const spot = useMemo(() => selected ? settled?.nodes.find((item) => item.id === selected) : undefined, [settled, selected]);
  const [lastSpot, setLastSpot] = useState(spot);
  if (lastSpot !== spot) {
    setLastSpot(spot);
    if (moved && spot && lastSpot?.id === spot.id && (spot.x !== lastSpot.x || spot.y !== lastSpot.y)
      && Math.abs(lastSpot.x - moved.x) * moved.scale < size.width / 2 && Math.abs(lastSpot.y - moved.y) * moved.scale < size.height / 2) {
      setMoved({ ...moved, x: moved.x + spot.x - lastSpot.x, y: moved.y + spot.y - lastSpot.y, ms: 0 });
    }
  }

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const read = () => setInk(readInk(element));
    read();
    const theme = new MutationObserver(read);
    theme.observe(document.documentElement, { attributes: true });
    void document.fonts.ready.then(read);
    const observer = new ResizeObserver(([entry]) => {
      const { width = 0, height = 0 } = entry?.contentRect ?? {};
      if (!width || !height) return;
      // Drawn before the next paint, or the old picture would be stretched for a moment.
      flushSync(() => {
        setSize({ width, height });
        setShape((before) => {
          const elsewhere = placed.current !== fills.current;
          placed.current = fills.current;
          if (before.aspect && !elsewhere && (filling.current || busy.current)) return before;
          const next = { aspect: layoutAspect(width, height - top), width: layoutWidth(width) };
          return next.aspect === before.aspect && next.width === before.width ? before : next;
        });
      });
    });
    observer.observe(element);
    return () => { theme.disconnect(); observer.disconnect(); };
  }, [top]);

  useLayoutEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context || !ink || !layout || !camera) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const [width, height] = [Math.round(size.width * ratio), Math.round(size.height * ratio)];
    if (element.width !== width || element.height !== height) {
      element.width = width;
      element.height = height;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    // Names keep clear of the details and the controls. Those are placed by now, since they lie inside this one.
    const over = (element.closest('[data-graph-full]') ?? element.closest('[data-graph-canvas]'))?.querySelectorAll<HTMLElement>('[data-graph-over]') ?? [];
    const ground = element.getBoundingClientRect();
    const reserved = [...over].map((item): [number, number, number, number] => {
      const { left, top, right, bottom } = item.getBoundingClientRect();
      return [left - ground.left - 4, top - ground.top - 4, right - ground.left + 4, bottom - ground.top + 4];
    });
    drawGraph(context, ink, { layout, near, camera, size, collapsed, order, active: current, matches, focus: faded, fade, selected, parts, suggested, glyphs, hideLoose, groupName, reserved, untitled: t('records.untitled'), loose: t('graph.loose') });
  }, [ink, layout, near, camera, size, collapsed, order, current, matches, faded, fade, selected, parts, suggested, glyphs, hideLoose, groupName, details, row, t]);

  const own = useRef(false);
  const touch = () => { own.current = true; touchMap(); };
  /** A drag or a wheel goes on from what is on the screen; a button or a key from where the view is going. */
  const move = (change: Parameters<typeof moveCamera>[4], ms = 0) => {
    if (!settled || !fit || !home) return;
    touch();
    setMoved((before) => ({ ...moveCamera((ms || before?.ms === 0 ? before : camera) ?? home, size, fit, settled.bounds, change), ms }));
  };
  const mover = useRef(move);
  useLayoutEffect(() => { mover.current = move; });
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (embedded && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const area = element.getBoundingClientRect();
      const speed = event.deltaMode === 0 ? (event.ctrlKey ? 0.01 : 0.002) : 0.06;
      mover.current({ factor: Math.exp(-event.deltaY * speed), at: { x: event.clientX - area.left, y: event.clientY - area.top } });
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [embedded]);

  // A new focus is shown whole, and leaving it keeps the view, unless something else is shown instead.
  const [focused, setFocused] = useState(inFocus);
  const [lastLit, setLastLit] = useState(lit);
  const [lastHome, setLastHome] = useState(home);
  const [leaving, setLeaving] = useState(false);
  if (focused !== inFocus || (lit && lit !== lastLit)) {
    setFocused(inFocus);
    setLastLit(lit);
    if (lit?.hold && inFocus) { if (!moved) setMoved(lastHome); }
    else if (inFocus || leaving || reshaped) { setMoved(undefined); setActive(undefined); setLeaving(false); }
    else if (!moved) setMoved(lastHome);
  }
  if (lastHome !== home) setLastHome(home);

  useLayoutEffect(() => { if (lit) own.current = false; }, [lit]);
  useImperativeHandle(place, () => () => ({ camera: moved, own: own.current }));
  const returned = useRef(back);
  useLayoutEffect(() => {
    if (!back || returned.current === back) return;
    returned.current = back;
    own.current = false;
    setMoved(back.camera);
    setActive(undefined);
  }, [back]);

  // Goes to a record someone looked up, and gives it the keyboard.
  const byKey = useRef(false);
  const quiet = useRef(false);
  const arrived = useRef(jump);
  useEffect(() => {
    if (!jump || arrived.current === jump || !layout || !fit || !home) return;
    arrived.current = jump;
    const node = layout.nodes.find((item) => item.id === jump.id);
    if (!node) return;
    const middle = middleOf(freeRooms(), size);
    setMoved((before) => {
      const scale = Math.min(zoomRange(fit).most, Math.max((before ?? home).scale, 1.7));
      return { x: node.x - middle.x / scale, y: node.y - middle.y / scale, scale };
    });
    setActive({ kind: 'node', node });
    setSpoken(describe(node));
    byKey.current = true;
    quiet.current = true;
    box.current?.focus({ preventScroll: true });
    quiet.current = false;
  });

  const reset = () => { touch(); setMoved(undefined); setActive(undefined); };
  const showAll = () => {
    if (focus && onFocus) { setLeaving(true); onFocus(undefined, 0); } else reset();
  };
  const away = Boolean(focus && onFocus) || Boolean(goal && fit && (Math.abs(goal.scale / fit.scale - 1) > 0.02 || Math.hypot(goal.x - fit.x, goal.y - fit.y) * fit.scale > 4));
  const explore = (group: PlacedGroup) => {
    setMoved(fitUnder(group.box ?? { x: group.x - group.r, y: group.y - group.r - 26, width: group.r * 2, height: group.r * 2 + 26 }, size, top, 2.2));
    setActive({ kind: 'node', node: group.anchor });
  };
  const activate = (target: Target) => {
    if (!layout) return;
    if (target.kind === 'node') onOpen(target.node);
    else if (target.kind === 'group') explore(target.group);
    else if (layout.loose) {
      setMoved(fitUnder(layout.loose, size, top, 2.2));
      setActive({ kind: 'node', node: layout.loose.members[0]! });
    }
  };

  const pointers = useRef(new Map<number, Point>());
  const drag = useRef<Point & { moved: boolean; target?: Target }>({ x: 0, y: 0, moved: false });
  const position = (event: { clientX: number; clientY: number }) => {
    const area = box.current!.getBoundingClientRect();
    return { x: event.clientX - area.left, y: event.clientY - area.top };
  };
  const under = (event: PointerEvent) =>
    layout && camera ? pick(layout, camera, size, collapsed, position(event), event.pointerType === 'touch' ? 18 : 9) : undefined;
  const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const point = position(event);
    // A press stops the view where it is.
    if (camera && camera !== goal) { touch(); setMoved({ ...camera, ms: 0 }); }
    drag.current = pointers.current.size ? { ...drag.current, moved: true } : { ...point, moved: false, target: under(event) };
    pointers.current.set(event.pointerId, point);
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const point = position(event);
    const before = pointers.current.get(event.pointerId);
    byKey.current = false;
    if (!before) {
      if (event.pointerType === 'touch') return;
      const next = under(event);
      if (targetKey(next) !== targetKey(current)) setActive(next);
      return;
    }
    if (!drag.current.moved && Math.hypot(point.x - drag.current.x, point.y - drag.current.y) < 5) return;
    if (!drag.current.moved) setActive(undefined);
    drag.current.moved = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, point);
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (!other) return move({ dx: point.x - before.x, dy: point.y - before.y });
    const gap = (from: Point) => Math.max(1, Math.hypot(from.x - other.x, from.y - other.y));
    move({
      factor: gap(point) / gap(before), at: { x: (point.x + other.x) / 2, y: (point.y + other.y) / 2 },
      dx: (point.x - before.x) / 2, dy: (point.y - before.y) / 2,
    });
  };
  const release = (event: PointerEvent) => pointers.current.delete(event.pointerId);

  /** Shows a target as if the pointer were on it, and brings it into view. */
  const focusOn = (target: Target) => {
    setActive(target);
    byKey.current = true;
    if (!goal || !fit || !layout) return;
    const point = target.kind === 'node' ? target.node : target.kind === 'group' ? target.group : center(layout);
    const { dx, dy } = intoRooms(project(goal, size, point), freeRooms(), size, 40, row === undefined ? 0 : top);
    if (dx || dy) move({ dx, dy }, QUICK);
    setSpoken(describeTarget(target));
  };
  const describeTarget = (target: Target) => {
    if (target.kind === 'loose') return `${t('graph.loose')}, ${t('graph.records', { n: layout?.loose?.members.length ?? 0 })}`;
    if (target.kind === 'group') return `${groupName(target.group)}, ${t('graph.records', { n: target.group.members.length })}`;
    return describe(target.node);
  };
  const describe = (node: PlacedNode) => {
    const collection = collections.find((item) => item.id === node.collectionId);
    return [node.title || t('records.untitled'), collection?.name, node.status && optionLabel(collection, node.status), links(node.degree)].filter(Boolean).join(', ');
  };
  const links = (n: number) => n === 1 ? t('graph.oneLink') : t('graph.links', { n });
  const first = (): Target | undefined => {
    if (!layout) return undefined;
    const chosen = !collapsed && selected && layout.nodes.find((node) => node.id === selected);
    if (chosen) return { kind: 'node', node: chosen };
    const group = layout.groups[0];
    if (collapsed) return group ? { kind: 'group', group } : layout.loose && { kind: 'loose' };
    const node = group?.anchor ?? layout.nodes[0];
    return node && { kind: 'node', node };
  };
  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.target !== event.currentTarget || !layout) return;
    const arrow = ARROWS[event.key];
    const focusable = current?.kind === 'node' ? current.node : layout.nodes.find((node) => node.id === selected);
    if (arrow && event.shiftKey) move({ dx: -arrow[0] * 80, dy: -arrow[1] * 80 }, QUICK);
    else if (arrow) {
      const from = current ?? first();
      if (!from) return;
      if (!current) focusOn(from);
      else if (from.kind === 'node') {
        const next = step(layout.nodes, from.node, ...arrow);
        if (next) focusOn({ kind: 'node', node: next });
      } else {
        const spots = [...layout.groups.map((group) => ({ x: group.x, y: group.y, target: { kind: 'group', group } as Target })),
          ...(layout.loose ? [{ ...center(layout), target: { kind: 'loose' } as Target }] : [])];
        const here = spots.find((item) => targetKey(item.target) === targetKey(from));
        const next = here && step(spots, here, ...arrow);
        if (next) focusOn(next.target);
      }
    } else if (event.key === '+' || event.key === '=') move({ factor: 1.5 }, QUICK);
    else if (event.key === '-') move({ factor: 1 / 1.5 }, QUICK);
    else if (event.key === 'Home') reset();
    else if (event.key === 'Escape' && current && byKey.current && !fullscreen && !focus) setActive(undefined);
    else if (onFocus && event.key === '0' && focus) onFocus(undefined, 0);
    else if (onFocus && /^[123]$/.test(event.key) && focusable) onFocus(focusable, Number(event.key));
    else if ((event.key === 'Enter' || event.key === ' ') && (current || focusable)) { if (!event.repeat) activate(current ?? { kind: 'node', node: focusable! }); }
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  let anchor: (Point & { r: number }) | undefined;
  if (current && camera && layout) {
    const point = current.kind === 'node' ? current.node : current.kind === 'group' ? current.group : center(layout);
    anchor = { ...project(camera, size, point), r: current.kind === 'node' ? drawnRadius(current.node, camera) * 1.3 + 4 : current.kind === 'group' ? bubbleRadius(current.group, camera) : 0 };
  }
  // The details stand where they cover the least of what the record links to.
  const avoid = current?.kind === 'node' && camera && layout
    ? layout.nodes.filter((item) => near.get(current.node.id)?.has(item.id)).map((item) => project(camera, size, item)) : [];
  const range = fit && zoomRange(fit);
  return (
    <div className={cn('relative min-h-80 overflow-hidden rounded-lg border bg-card', className)} data-graph-canvas={collapsed ? 'bubbles' : 'points'}>
      <span id={help} className="sr-only">{t('graph.help')}{onFocus && ` ${t('graph.moreHelp')}`}</span>
      <div ref={box} role="application" tabIndex={0} aria-describedby={help}
        aria-label={t('graph.canvas', { nodes: layout?.nodes.length ?? 0, edges: layout?.edges.length ?? 0 })}
        className={cn('absolute inset-0 select-none outline-none',
          embedded ? 'touch-pan-y' : 'touch-none', current ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing')}
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={release} onPointerCancel={release}
        onPointerLeave={(event) => { if (event.pointerType !== 'touch') setActive(undefined); }}
        onClick={() => {
          // A click has whole pixels only, which between close points can name another one than the press did.
          const { moved: dragged, target } = drag.current;
          if (target && !dragged) activate(target);
        }}
        onFocus={(event) => {
          if (quiet.current || current || !event.currentTarget.matches(':focus-visible')) return;
          const target = first();
          if (target) focusOn(target);
        }}
        onBlur={() => setActive(undefined)}
        onKeyDown={keyboard}>
        <canvas ref={canvas} aria-hidden="true" className="size-full" />
      </div>
      <span role="status" className="sr-only">{spoken}</span>
      {/* A small map has no room for details; the page around it names what was chosen. */}
      {!embedded && current && anchor && layout && <GraphTooltip target={current} layout={layout} anchor={anchor} size={size} order={order} collections={collections} avoid={avoid} live={live} groupName={groupName} links={links} top={row === undefined ? 0 : top} onPlace={setDetails} />}
      {!embedded && ink && settled && camera && <GraphOverview layout={settled} camera={camera} size={size} order={order} ink={ink}
        onMove={(point) => { touch(); setMoved({ scale: camera.scale, ...point, ms: 0 }); }} />}
      <div ref={icons} hidden>{collections.map((item) => <span key={item.id} data-type={item.id}><CollectionIcon collection={item} /></span>)}</div>
      {(children || types) && <div data-graph-head="" className={cn('@container pointer-events-none absolute inset-x-2 flex flex-wrap items-start gap-2', row === undefined ? 'top-2' : 'top-15')}>
        {children && <div data-graph-over="" data-graph-bar="" className="pointer-events-auto min-w-0 max-w-full @max-[640px]:order-last">{children}</div>}
        {types && <div data-graph-over="" className="pointer-events-auto min-w-0 @min-[640px]:ml-auto max-w-full">{types}</div>}
      </div>}
      {(!embedded || away) && <div role="group" aria-label={t('graph.zoomControls')} data-slot="floating-bar" data-graph-over="" data-tip-up=""
        className="absolute bottom-2 left-2 flex items-center gap-(--bar-gap) rounded-(--radius-bar) bg-background p-(--bar-padding) shadow-elevation-2 ring-1 ring-border">
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('graph.zoomOut')} {...tip(t('graph.zoomOut'))}
          disabled={!goal || !range || goal.scale <= range.least} onClick={() => move({ factor: 1 / 1.5 }, QUICK)}><Minus aria-hidden="true" /></Button>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('graph.zoomIn')} {...tip(t('graph.zoomIn'))}
          disabled={!goal || !range || goal.scale >= range.most} onClick={() => move({ factor: 1.5 }, QUICK)}><Plus aria-hidden="true" /></Button>
        {away && <Button type="button" variant="secondary" size="sm" className="h-8 gap-1.5" {...tip(t('graph.reset'))} onClick={showAll}>
          <Maximize aria-hidden="true" />{t('graph.wholeMap')}</Button>}
      </div>}
    </div>
  );
}

const center = ({ loose }: GraphLayout) => loose ? { x: loose.x + loose.width / 2, y: loose.y + loose.height / 2 } : { x: 0, y: 0 };
