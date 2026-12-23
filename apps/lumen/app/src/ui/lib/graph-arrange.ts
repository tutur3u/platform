import { dayOf } from './graph-filter';
import { type Group, groupRecords } from './graph-groups';
import type { Box, PlacedGroup, PlacedNode } from './graph-layout';

/** How the records are laid out: near what they link to, one box per project, or by date. */
export const ARRANGEMENTS = ['groups', 'projects', 'time'] as const;
export type Arrangement = (typeof ARRANGEMENTS)[number];

export type PeriodUnit = 'day' | 'month' | 'quarter' | 'year';
/** What a box holds when no record names it. */
export type GroupTitle = { kind: 'none' } | { kind: 'undated' } | { kind: 'period'; unit: PeriodUnit; day: string };
type Section = Group<PlacedNode> & { title?: GroupTitle };

/** The distance between points in a box, which leaves room for a short name under each. */
const STEP = 26;
const FRAME = 12;
const GAP = 16;
/** Room for the name of a box. It grows with the picture, so names stay readable when all of it is in view. */
const HEADING = 26;
const HEADING_SHARE = 0.052;
/** On a tall, narrow screen the picture is smaller, so names need more of it. */
const HEADING_SHARE_TALL = 0.078;
/** The width the name of a box needs, as a share of the height of the whole picture. A date is short. */
const ROOM_FOR_NAME = { projects: 0.22, time: 0.115 };
/** The largest point in a box, so neighbours never touch. */
const LARGEST = 7.5;
/** More boxes than this along the time line would be too narrow to read. */
const MOST_DAYS = 14;
const MOST_PERIODS = 24;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** One box per project with its records, then one with everything that belongs to no project. */
export function projectSections(nodes: PlacedNode[], links: { source: string; target: string }[], projects: ReadonlySet<string>, hubs?: ReadonlySet<string>): Section[] {
  const own = groupRecords(nodes, links, projects, hubs).filter((group) => projects.has(group.anchor.collectionId));
  const placed = new Set(own.flatMap((group) => group.members));
  const rest = nodes.filter((node) => !placed.has(node));
  const sections: Section[] = own.map(({ anchor, members }) => ({ anchor, members: byType(members, anchor) }));
  if (rest.length) sections.push({ anchor: rest[0]!, members: byType(rest), title: { kind: 'none' } });
  return sections;
}

/** The project first, then records of one type together, the most linked first. */
function byType(members: PlacedNode[], first?: PlacedNode) {
  const counts = new Map<string, number>();
  for (const { collectionId } of members) counts.set(collectionId, (counts.get(collectionId) ?? 0) + 1);
  return [...members].sort((a, b) => Number(b === first) - Number(a === first) || counts.get(b.collectionId)! - counts.get(a.collectionId)!
    || compare(a.collectionId, b.collectionId) || b.degree - a.degree || compare(a.title, b.title) || compare(a.id, b.id));
}

const startOf = (day: string, unit: PeriodUnit) => unit === 'day' ? day : unit === 'month' ? `${day.slice(0, 7)}-01`
  : unit === 'quarter' ? `${day.slice(0, 4)}-${String(Math.floor((Number(day.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, '0')}-01` : `${day.slice(0, 4)}-01-01`;

/** Records in the order of their dates, one box per day, month, quarter or year, whichever keeps the boxes few. */
export function timeSections(nodes: PlacedNode[]): Section[] {
  const dated = nodes.flatMap((node) => { const day = dayOf(node); return day ? [{ node, day }] : []; })
    .sort((a, b) => compare(a.day, b.day) || compare(a.node.collectionId, b.node.collectionId) || compare(a.node.title, b.node.title) || compare(a.node.id, b.node.id));
  const count = (unit: PeriodUnit) => new Set(dated.map(({ day }) => startOf(day, unit))).size;
  const unit = count('day') <= MOST_DAYS ? 'day' : (['month', 'quarter'] as const).find((item) => count(item) <= MOST_PERIODS) ?? 'year';
  const periods = new Map<string, PlacedNode[]>();
  for (const { node, day } of dated) {
    const key = startOf(day, unit);
    const list = periods.get(key);
    if (list) list.push(node); else periods.set(key, [node]);
  }
  const sections: Section[] = [...periods].map(([day, members]) => ({ anchor: members[0]!, members, title: { kind: 'period', unit, day } }));
  const undated = nodes.filter((node) => !dayOf(node));
  if (undated.length) sections.push({ anchor: undated[0]!, members: undated, title: { kind: 'undated' } });
  return sections;
}

interface Plan { boxes: (Box & { columns: number })[]; width: number; height: number; heading: number }

/** Boxes of one width in rows, and the box for the rest under all of them. */
function planGrid(sections: Section[], columns: number, across: number, heading: number): Plan {
  const wide = columns * STEP + FRAME * 2;
  const main = sections.filter((section) => section.title?.kind !== 'none');
  const width = Math.max(1, Math.min(across, main.length)) * (wide + GAP) - GAP;
  const boxes: Plan['boxes'] = [];
  let y = 0;
  for (let start = 0; start < main.length; start += across) {
    const row = main.slice(start, start + across);
    const height = Math.max(...row.map((section) => Math.ceil(section.members.length / columns))) * STEP + FRAME * 2 + heading;
    row.forEach((_, index) => boxes.push({ x: index * (wide + GAP), y, width: wide, height, columns }));
    y += height + GAP;
  }
  const rest = sections.find((section) => section.title?.kind === 'none');
  if (rest) {
    const most = Math.floor((width - FRAME * 2) / STEP);
    const height = Math.ceil(rest.members.length / most) * STEP + FRAME * 2 + heading;
    boxes.push({ x: 0, y, width, height, columns: most });
    y += height + GAP;
  }
  return { boxes, width, height: y - GAP, heading };
}

/** Boxes of one height from left to right, going on below when a line is full. */
function planLine(sections: Section[], rows: number, least: number, most: number, heading: number): Plan {
  const height = rows * STEP + FRAME * 2 + heading;
  const boxes: Plan['boxes'] = [];
  let [x, y, width] = [0, 0, 0];
  for (const section of sections) {
    const columns = Math.max(least, Math.ceil(section.members.length / rows));
    const wide = columns * STEP + FRAME * 2;
    if (x && x + wide > most) { x = 0; y += height + GAP; }
    boxes.push({ x, y, width: wide, height, columns });
    x += wide + GAP;
    width = Math.max(width, x - GAP);
  }
  return { boxes, width, height: y + height, heading };
}

/** Puts the records of each section in a box, and the boxes in the shape that shows them largest. */
export function placeSections(sections: Section[], arrangement: Exclude<Arrangement, 'groups'>, aspect: number): PlacedGroup[] {
  if (!sections.length) return [];
  const largest = Math.max(...sections.map((section) => section.members.length));
  /** Smaller is better: the height of a view of this shape that holds it all. */
  const cost = (plan: Plan) => Math.max(plan.height, plan.width / aspect);
  /** Boxes too narrow for their names count as larger. */
  const price = (plan: Plan) => cost(plan) * (1 + (arrangement === 'time' ? 12 : 2) * Math.max(0, ROOM_FOR_NAME[arrangement] - Math.min(...plan.boxes.map((box) => box.width)) / cost(plan)));
  const plans = (heading: number) => {
    const found: Plan[] = [];
    if (arrangement === 'projects') {
      for (let columns = 5; columns <= Math.max(5, Math.min(24, largest)); columns++) {
        for (let across = 1; across <= Math.min(40, sections.length); across++) found.push(planGrid(sections, columns, across, heading));
      }
    } else for (let rows = 3; rows <= Math.max(3, Math.min(80, largest)); rows++) {
      // One line first, since that is how time is read; more lines only where they show the records larger.
      for (const least of [2, 3, 4, 5, 6, 7]) {
        const { width } = planLine(sections, rows, least, Infinity, heading);
        for (let lines = 1; lines <= 6; lines++) found.push(planLine(sections, rows, least, lines === 1 ? width : width / lines * 1.12, heading));
      }
    }
    return found.reduce((best, plan) => price(plan) < price(best) ? plan : best);
  };
  const plan = plans(Math.max(HEADING, cost(plans(HEADING)) * (aspect < 1 ? HEADING_SHARE_TALL : HEADING_SHARE)));
  const down = arrangement === 'time';
  return sections.map((section, index): PlacedGroup => {
    const spot = plan.boxes[index]!;
    const box = { x: spot.x - plan.width / 2, y: spot.y - plan.height / 2, width: spot.width, height: spot.height };
    const rows = Math.max(1, Math.floor((box.height - FRAME * 2 - plan.heading) / STEP));
    section.members.forEach((node, at) => {
      const [column, row] = down ? [Math.floor(at / rows), at % rows] : [at % spot.columns, Math.floor(at / spot.columns)];
      node.r = Math.min(LARGEST, node.r);
      node.x = box.x + FRAME + (column + 0.5) * STEP;
      node.y = box.y + FRAME + plan.heading + (row + 0.5) * STEP;
    });
    return { ...section, x: box.x + box.width / 2, y: box.y + box.height / 2, r: Math.min(box.width, box.height) / 2, box, heading: plan.heading };
  });
}
