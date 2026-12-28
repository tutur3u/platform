import { dayOf } from '../lib/dates';

interface Node {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
}

export const DAY_HREF = '#lumen-day-';
const LEADING_DAY = /^(\d{4}-\d{2}-\d{2})(?![\w-])/;

/** Marks the date a list item starts with, so it is shown like every other date. The text itself stays as it was written. */
export function markdownDates() {
  function mark(node: Node | undefined) {
    const child = node?.children?.[0];
    if (!node?.children || !child) return;
    if (child.type === 'strong' || child.type === 'emphasis') return mark(child);
    const day = child.type === 'text' ? LEADING_DAY.exec(child.value ?? '')?.[1] : undefined;
    if (!day || dayOf(day) === null) return;
    const rest = child.value!.slice(day.length);
    node.children.splice(0, 1, { type: 'link', url: DAY_HREF + day, children: [{ type: 'text', value: day }] },
      ...(rest ? [{ type: 'text', value: rest }] : []));
  }
  function visit(node: Node) {
    if (node.type === 'listItem' && node.children?.[0]?.type === 'paragraph') mark(node.children[0]);
    node.children?.forEach(visit);
  }
  return visit;
}
