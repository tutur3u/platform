import { MOTION } from './motion';

/** Opening plays this forward and closing plays it backward, so turning back halfway goes on from where it is. */
const EDGE_IN = 'cubic-bezier(0.3, 0, 0.1, 1)';
const LONG = MOTION.base;
/** What leaves is quicker. */
const CLOSING = 1.25;

/** Where along the way something fades. What takes another place is half gone when its other copy is half there. */
const FADES = {
  /** A name beside an icon, once there is room for it. */
  text: [{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }],
  /** What reaches to the edge itself. */
  late: [{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }],
  /** An icon with another place in the rail. */
  spot: [{ opacity: 0 }, { opacity: 0, offset: 0.2 }, { opacity: 1, offset: 0.8 }, { opacity: 1 }],
  /** The same icon in the rail. */
  rail: [{ opacity: 1 }, { opacity: 0, offset: 0.65 }, { opacity: 0 }],
  /** An icon that keeps its place is drawn once. */
  same: [{ opacity: 0 }, { opacity: 0 }],
} satisfies Record<string, Keyframe[]>;

interface Icon { x: number; y: number; look: string }
const iconOf = (row: Element): Icon | undefined => {
  const icon = row.querySelector('svg, img');
  if (!icon) return undefined;
  const { left, top, width, height } = icon.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2, look: icon.innerHTML || icon.getAttribute('src') || '' };
};
const samePlace = (a: Icon, b: Icon) => Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2 && a.look === b.look;
const pressable = (panel: Element) => [...panel.querySelectorAll('a, button')];

/** The parts of the sidebar that move, and the page beside it. Without the rail only the page moves. */
export interface SidebarParts { panel: HTMLElement; rail: HTMLElement | null; page: HTMLElement | null }
/** Open or closed, how wide, and where the page begins. `before` is how it was. */
export interface SidebarPlace { open: boolean; width: number; slot: number }

export class SidebarMotion {
  private tracks: Animation[] = [];
  private beside: Animation | undefined;
  private frame = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Where the page stood before, and how it goes from there. */
  private left: { seen: number; joined: boolean; width: number; way: number } | undefined;

  constructor(private readonly narrow: number, private readonly done: () => void) {}

  get moving() { return this.tracks.length > 0; }

  /** Moves the sidebar from how it was to how it is. The layout has changed already; this only shows the way there. */
  go({ panel, rail, page }: SidebarParts, before: SidebarPlace, now: SidebarPlace) {
    const clock = this.tracks[0]?.currentTime;
    const at = typeof clock === 'number' ? clock : before.open ? LONG : 0;
    const edge = this.moving ? panel.getBoundingClientRect().right : before.open ? before.width : this.narrow;
    // Where the page is seen. Its layout stands at its new place already.
    const seen = before.slot + (page && this.beside ? page.getBoundingClientRect().left - now.slot : 0);
    const turns = rail !== null && before.open !== now.open;
    const joined = turns && now.slot === (now.open ? now.width : this.narrow) && Math.abs(edge - seen) < 1.5;
    this.beside?.cancel();
    this.beside = undefined;
    this.left = { seen, joined, width: now.width, way: now.slot - seen };
    if (turns) {
      this.cancel();
      this.tracks = this.fades(panel, rail).concat(this.edges(panel, now.width - this.narrow));
    }
    if (page && seen !== now.slot) {
      this.beside = joined
        ? page.animate([{ transform: `translateX(${this.narrow - now.slot}px)`, easing: EDGE_IN }, { transform: `translateX(${now.width - now.slot}px)` }], { duration: LONG, fill: 'both' })
        : page.animate([{ transform: `translateX(${seen - now.slot}px)` }, { transform: 'none' }], { duration: LONG, easing: EDGE_IN });
    }
    const beside = this.beside;
    if (beside) beside.onfinish = () => { beside.cancel(); if (this.beside === beside) this.beside = undefined; };
    if (turns) this.play(joined && beside ? [...this.tracks, beside] : this.tracks, at, now.open);
  }

  /** The picture of the page before goes the same way as the page, frame by frame. */
  follow(group: string) {
    const { left, beside } = this;
    if (!left || !beside) return;
    const { seen, joined, width, way } = left;
    const picture = document.documentElement.animate(joined
      ? [{ translate: `${this.narrow - seen}px 0px`, easing: EDGE_IN }, { translate: `${width - seen}px 0px` }]
      : [{ translate: '0px 0px', easing: EDGE_IN }, { translate: `${way}px 0px` }], { pseudoElement: group, duration: LONG, fill: 'both' });
    picture.pause();
    picture.currentTime = beside.currentTime;
    const start = () => {
      if (beside.startTime === null && beside.playState !== 'idle') return void requestAnimationFrame(start);
      picture.playbackRate = beside.playbackRate;
      picture.startTime = beside.startTime;
    };
    start();
  }

  stop() {
    this.beside?.cancel();
    this.beside = undefined;
    this.cancel();
  }

  private cancel() {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    for (const track of this.tracks) track.cancel();
    this.tracks = [];
  }

  /** The sidebar slides in from the left behind its own edge, and what is in it slides the other way, so that stays where it is. */
  private edges(panel: HTMLElement, way: number) {
    const slide = (element: Element, from: number) => element.animate([{ transform: `translateX(${from}px)`, easing: EDGE_IN }, { transform: 'translateX(0px)' }], { duration: LONG, fill: 'both' });
    return [slide(panel, -way), slide(panel.firstElementChild!, way)];
  }

  private fades(panel: HTMLElement, rail: HTMLElement) {
    const fade = (element: Element, kind: keyof typeof FADES) => element.animate(FADES[kind], { duration: LONG, fill: 'both' });
    const wide = pressable(panel).map((row) => ({ row, icon: iconOf(row) }));
    const kept = new Set<Element>();
    const tracks = pressable(rail).flatMap((row) => {
      const icon = iconOf(row);
      const twin = icon && wide.find((other) => other.icon && samePlace(icon, other.icon))?.row;
      if (!twin) return fade(row, 'rail');
      kept.add(twin);
      // The coloured ground of a row grows with it.
      const more = twin.getBoundingClientRect().width - row.getBoundingClientRect().width;
      const round = getComputedStyle(twin).borderTopLeftRadius;
      const ground = (cut: number) => `inset(0px ${cut}px 0px 0px round ${round})`;
      return more < 1 ? fade(row, 'same')
        : [fade(row, 'same'), twin.animate([{ clipPath: ground(more), easing: EDGE_IN }, { clipPath: ground(0) }], { duration: LONG, fill: 'both' })];
    });
    const mark = rail.querySelector('[data-side="mark"]');
    if (mark && !mark.querySelector('button')) tracks.push(fade(mark, 'same'));
    for (const part of panel.querySelectorAll('nav > *')) {
      // A list without a counterpart in the rail comes and goes as one.
      const whole = !part.querySelector('[data-side]') && ![...kept].some((row) => part.contains(row));
      if (whole) tracks.push(fade(part, 'late'));
      else for (const one of part.querySelectorAll<HTMLElement>('[data-side]')) {
        const kind = one.dataset.side;
        if (kind === 'text' || kind === 'late' || kind === 'spot') tracks.push(fade(one, kind));
      }
    }
    return tracks;
  }

  /** All of it runs on one clock, so what slides against each other stays still. It begins with the first frame that shows it. */
  private play(tracks: Animation[], at: number, open: boolean) {
    const rate = open ? 1 : -CLOSING;
    for (const track of tracks) { track.pause(); track.currentTime = at; }
    const end = () => {
      if (this.tracks[0] !== tracks[0]) return;
      // The sidebar stands as it is at rest before the last of the movement is taken away, so no frame shows both.
      this.done();
      this.stop();
    };
    this.frame = requestAnimationFrame(() => {
      const now = Number(document.timeline.currentTime);
      for (const track of tracks) { track.playbackRate = rate; track.startTime = now - at / rate; }
      tracks[0]!.onfinish = end;
    });
    // A window that is hidden meanwhile draws no frames.
    this.timer = setTimeout(end, LONG * 5);
  }
}
