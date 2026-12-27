import {
  AlignLeft,
  AtSign,
  CalendarDays,
  ChevronDownSquare,
  Clock,
  Gauge,
  Hash,
  Link,
  ListChecks,
  ListOrdered,
  type LucideIcon,
  Minus,
  Phone,
  CircleDot,
  SeparatorHorizontal,
  SlidersHorizontal,
  Star,
  TextCursorInput,
  Type,
} from '@tuturuuu/icons/lucide';
import type { Kind } from './draft';

/** What can be added here. Pictures wait for files on this Mac, and YouTube needs the internet; both stay as they are in a form that has them. */
export const QUESTIONS = [
  'short_text',
  'long_text',
  'email',
  'phone',
  'number',
  'url',
  'single_choice',
  'multiple_choice',
  'dropdown',
  'ranking',
  'linear_scale',
  'rating',
  'nps',
  'date',
  'time',
] as const satisfies readonly Kind[];
export const BLOCKS = [
  'rich_text',
  'section_break',
  'divider',
] as const satisfies readonly Kind[];
export type Offered = (typeof QUESTIONS)[number] | (typeof BLOCKS)[number];
export const isOffered = (kind: Kind): kind is Offered =>
  ([...QUESTIONS, ...BLOCKS] as Kind[]).includes(kind);

export const ICONS: Record<Offered, LucideIcon> = {
  short_text: TextCursorInput,
  long_text: AlignLeft,
  email: AtSign,
  phone: Phone,
  number: Hash,
  url: Link,
  single_choice: CircleDot,
  multiple_choice: ListChecks,
  dropdown: ChevronDownSquare,
  ranking: ListOrdered,
  linear_scale: SlidersHorizontal,
  rating: Star,
  nps: Gauge,
  date: CalendarDays,
  time: Clock,
  rich_text: Type,
  section_break: SeparatorHorizontal,
  divider: Minus,
};
