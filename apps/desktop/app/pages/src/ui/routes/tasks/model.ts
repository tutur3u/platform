import type { RecordData } from '../../types';

export const stages = ['todo', 'in_progress', 'done'] as const;
export type Stage = typeof stages[number];
export const priorities = ['high', 'medium', 'low'] as const;

export function stage(data: RecordData): Stage {
  if (data.done === true || data.status === 'done') return 'done';
  return data.status === 'in_progress' ? 'in_progress' : 'todo';
}

export function move(data: RecordData, status: Stage): RecordData {
  return { ...data, status, done: status === 'done' };
}

export function localDay(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

export function due(data: RecordData, today: string) {
  const date = data.due_date;
  if (!date || typeof date !== 'string' || stage(data) === 'done') return null;
  return date < today ? 'late' : date === today ? 'today' : null;
}

export function priority(data: RecordData) {
  return priorities.find(value => value === data.priority);
}

export function compare(a: RecordData, b: RecordData) {
  const rank = (data: RecordData) => priorities.findIndex(value => value === data.priority);
  const order = (rank(a) + 1 || priorities.length + 1) - (rank(b) + 1 || priorities.length + 1);
  if (order) return order;
  if (!a.due_date || !b.due_date) return Number(Boolean(b.due_date)) - Number(Boolean(a.due_date));
  return String(a.due_date).localeCompare(String(b.due_date));
}
