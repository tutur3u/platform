import { AlertTriangle, CalendarClock, ChartColumn, FileImage, GanttChart, Hash, Info, Lightbulb, Link2, ListCollapse, MessageSquareQuote, Rows3, Star, Target, Text } from '@tuturuuu/icons/lucide';
import type { BlockKind, Tone } from '../../lib/entry/block';

export const BLOCK_ICONS: Record<BlockKind, typeof Info> = {
  timeline: GanttChart, chart: ChartColumn, callout: MessageSquareQuote, facts: Text, progress: Target, links: Link2, file: FileImage, section: ListCollapse,
  records: Rows3, number: Hash, upcoming: CalendarClock,
};
export const TONE_ICONS: Record<Tone, typeof Info> = { note: Info, tip: Lightbulb, important: Star, warning: AlertTriangle };
