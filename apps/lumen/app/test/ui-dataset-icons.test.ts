import { expect, test } from 'bun:test';
import { DEFAULT_COLLECTIONS } from '../src/domain/templates';
import { DATASET_ICONS, datasetIcon, defaultIconName } from '../src/ui/lib/dataset-icons';

const named = (name: string) => ({ id: 'x', kind: 'dataset' as const, name, icon: null });

test('collections people see side by side have different icons', () => {
  const icons = [...DEFAULT_COLLECTIONS.map((item) => ({ ...item, icon: null })), named('Projects'), named('Decisions'), named('Trips')].map((item) => datasetIcon(item).name);
  expect(new Set(icons).size).toBe(icons.length);
  expect(icons.every((name) => DATASET_ICONS.some((item) => item.name === name))).toBe(true);
});

test('a dataset is recognised by its name in both languages, and a renamed built-in one by its id', () => {
  expect(datasetIcon(named(' Dự án ')).name).toBe(datasetIcon(named('projects')).name);
  expect(datasetIcon(named('Quyết định')).name).toBe(datasetIcon(named('Decision')).name);
  expect(datasetIcon({ ...named('Trips'), id: 'default-events' }).name).toBe('Calendar');
  expect(defaultIconName(named('Project budget'))).toBe('Database');
  expect(defaultIconName({ kind: 'notes', name: 'Projects' })).toBe('FileText');
});

test('a chosen icon always wins, also the plain one', () => {
  expect(datasetIcon({ ...named('Projects'), icon: 'Database' }).name).toBe('Database');
  expect(datasetIcon({ ...named('Projects'), icon: 'NotShipped' }).name).toBe('Briefcase');
  expect(datasetIcon(undefined).name).toBe('Database');
});
