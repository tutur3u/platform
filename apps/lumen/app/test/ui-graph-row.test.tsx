import { afterEach, beforeEach, expect, test } from 'bun:test';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import type { ComponentProps, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GraphDisplay } from '../src/ui/components/graph-display';
import { GraphFilters } from '../src/ui/components/graph-filters';
import { GraphButton } from '../src/ui/components/graph-row';
import { GraphSearch } from '../src/ui/components/graph-search';
import { GraphTypes } from '../src/ui/components/graph-types';
import { GraphViews } from '../src/ui/components/graph-views';
import { I18nProvider } from '../src/ui/i18n';
import { NO_FILTER } from '../src/ui/lib/graph-filter';
import { fitTypes } from '../src/ui/lib/graph-types-fit';

const original = { localStorage: globalThis.localStorage, document: globalThis.document };
const browser = globalThis.navigator;
beforeEach(() => {
  Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => {} }, document: { documentElement: {} } });
  Object.defineProperty(globalThis, 'navigator', { value: { language: 'en', platform: 'MacIntel' }, configurable: true, writable: true });
});
afterEach(() => {
  Object.assign(globalThis, original);
  Object.defineProperty(globalThis, 'navigator', { value: browser, configurable: true, writable: true });
});

const draw = (what: ReactNode) => renderToStaticMarkup(<I18nProvider><TooltipProvider>{what}</TooltipProvider></I18nProvider>);
const nothing = () => {};
const choices = { types: [{ value: 'lamps', count: 12 }, { value: 'boats', count: 3 }], projects: [], tags: [], statuses: [], links: [] };
const types = Array.from({ length: 14 }, (_, i) => ({ name: `Type ${i}`, count: 10 ** (i % 4) }));

test('in the row, types keep to icons and counts, and the last ones go into the menu first', () => {
  expect(fitTypes(types, 5_000)).toMatchObject({ named: true, inBar: types });
  expect(fitTypes(types, 5_000, true)).toMatchObject({ named: false, inBar: types });
  let before = types.length;
  for (let room = 1_200; room >= 0; room -= 20) {
    const { inBar } = fitTypes(types, room, true);
    expect(inBar).toEqual(types.slice(0, inBar.length));
    expect(inBar.length).toBeLessThanOrEqual(before);
    before = inBar.length;
  }
  expect(before).toBe(0);
});

test('an icon in the row has its full name for everyone, and one tooltip', () => {
  for (const [compact, attribute, other] of [[true, 'data-tip', 'title'], [false, 'title', 'data-tip']] as const) {
    const html = draw(<GraphButton compact={compact} label="Leave full screen" />);
    expect(html).toContain('aria-label="Leave full screen"');
    expect(html).toContain(`${attribute}="Leave full screen"`);
    expect(html).not.toContain(`${other}=`);
  }
  for (const control of [<GraphDisplay key="display" compact arrangement="groups" onArrangement={nothing} hasProjects suggested onSuggested={nothing} suggestions={2} />,
    <GraphViews key="views" compact now={{ filter: NO_FILTER, layout: 'groups', steps: 0 }} onShow={nothing} onImage={async () => {}} />]) expect(draw(control)).toMatch(/aria-label="([^"]+)"[^>]*data-tip="\1"/);
});

test('filters are an icon with a number while some are on', () => {
  const filters = (filter = NO_FILTER) => draw(<GraphFilters compact filter={filter} onChange={nothing} choices={choices} nameOf={(_list, value) => value} order={[]} />);
  expect(filters()).toContain('aria-label="Filters"');
  expect(filters()).not.toMatch(/>\d+</);
  const on = filters({ ...NO_FILTER, linkedOnly: true, tags: ['harbour'] });
  expect(on).toContain('aria-label="Filters, 2 on"');
  expect(on).toMatch(/>2</);
});

test('without room for any type, the whole filter is one icon that opens the menu', () => {
  const html = draw(<GraphTypes compact choices={choices} filter={NO_FILTER} onChange={nothing} names={new Map([['lamps', 'Lamps'], ['boats', 'Boats']])} order={['lamps', 'boats']}
    collections={[]} looks={new Map()} suggested={false} hubs={false} />);
  expect(html.match(/<button/g)).toHaveLength(1);
  expect(html).toContain('data-tip="Types and kinds of links"');
  expect(html).not.toContain('+2');
});

test('search is an icon that opens into the same field, and keeps its words when it closes', () => {
  const field = (more: Partial<ComponentProps<typeof GraphSearch>>) => draw(<GraphSearch input={{ current: null }} value="" onChange={nothing} filtered={false} order={[]} names={new Map()} onPick={nothing} onClear={nothing} {...more} />);
  expect(field({})).not.toContain('<button');
  const closed = field({ compact: true });
  expect(closed).toContain('data-tip="Find a record (/)"');
  // The field is always there, so the shortcut can go to it.
  expect(closed.match(/<input/g)).toHaveLength(1);
  const open = field({ compact: true, expanded: true });
  expect(open).not.toContain('Find a record (/)');
  expect(open).toContain('aria-label="Close search"');
  const kept = field({ compact: true, value: 'lamp' });
  expect(kept).toContain('aria-label="Find a record: lamp"');
  expect(kept).toContain('value="lamp"');
});
