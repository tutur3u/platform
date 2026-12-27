import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { edufestHall } from '../../../../../packages/worlds/src/edufest-hall';
import type { Booth } from '../../src/shared/worlds/booths';
import { en, vi } from '../src/ui/app/texts/showcase';
import { I18nProvider } from '../src/ui/i18n';
import { boothsQuery } from '../src/ui/routes/worlds/showcase/calls';
import { ShowcaseView } from '../src/ui/routes/worlds/showcase';
import { findBoxes } from '../src/ui/routes/worlds/showcase/find';
import { BOXES, HALL } from '../src/ui/routes/worlds/showcase/hall';
import { Visitor } from '../src/ui/routes/worlds/showcase/visitor';
import { wordsIn } from '../src/ui/routes/worlds/showcase/visitor-words';
import { pretendApp } from './pretend-app';

pretendApp('worlds.booths');

const PLACE = 'https://showcase.ieeai.net/edufest/';
/** Invented booths. Nobody and no school in them is real. */
const example = (id: string): Booth => ({
  id,
  title: { vi: `Hà Nội thử ${id}`, en: `Example <b>${id}</b>` },
  description: { vi: 'Chỉ để thử.', en: 'Only for a test.' },
  school: 'Example school',
  level: 'THPT',
  presenter: 'Example person',
  province: 'Đà Nẵng',
  sourceUrl: `${PLACE}?booth=${id}`,
});
const list = BOXES.map(({ id }) => example(id));
const booths = new Map(list.map((booth) => [booth.id, booth]));

test('the hall is the one that visitors of Worlds see', () => {
  expect<number>(HALL.width).toBe(edufestHall.bounds.width);
  expect<number>(HALL.depth).toBe(edufestHall.bounds.depth);
  expect(edufestHall.spawns).toEqual([{ ...HALL.entrance, heading: 180 }]);
  const objects = BOXES.map(({ number: _, ...box }) => ({
    ...box,
    kind: 'booth',
    elevation: 0,
  }));
  const isBooth = ({ kind }: { kind: string }) => kind === 'booth';
  expect(edufestHall.objects.filter(isBooth) as unknown[]).toEqual(objects);
  const others = edufestHall.objects.filter((one) => !isBooth(one));
  expect(
    others.map(({ x, z, width, depth }) => ({ x, z, width, depth }))
  ).toEqual([{ ...HALL.stage }]);
});

test('booths are found by number and by words, without accents too', () => {
  const find = (typed: string, known = booths) =>
    findBoxes(typed, wordsIn('vi'), known)?.map(({ id }) => id);
  expect(find(' ')).toBeUndefined();
  expect(find('b05')).toEqual([
    'b05',
    'b50',
    'b51',
    'b52',
    'b53',
    'b54',
    'b55',
  ]);
  expect(find('Gian 23')).toEqual(['b23']);
  expect(find('ha noi')).toHaveLength(55);
  expect(find('da nang')).toHaveLength(55);
  expect(find('ha noi', new Map())).toEqual([]);
  expect(find('nowhere')).toEqual([]);
});

const draw = (given?: unknown) => {
  const client = new QueryClient();
  if (given) client.setQueryData(boothsQuery.queryKey, given as never);
  return renderToString(
    <I18nProvider>
      <QueryClientProvider client={client}>
        <ShowcaseView />
      </QueryClientProvider>
    </I18nProvider>
  );
};

test('the whole hall is there before any answer, and the page says what it knows', () => {
  const states = [
    [undefined, 'showcase.loading'],
    [{ state: 'none' }, 'showcase.none'],
    [{ state: 'offline' }, 'showcase.offline'],
    [{ state: 'failed' }, 'showcase.failed'],
  ] as const;
  for (const [given, says] of states) {
    const html = draw(given);
    expect(html).toContain(en[says]);
    expect(html.split('data-box=').length - 1).toBe(55);
    expect(html.includes(`>${en['showcase.retry']}<`)).toBe(
      given !== undefined
    );
    expect(html).toContain(en['showcase.lead']);
  }
  const html = draw({ state: 'published', booths: list });
  expect(html).toContain('published texts of all 55 booths');
  expect(html).not.toContain(`>${en['showcase.retry']}<`);
});

test('visitors read their own language', () => {
  for (const [language, title] of [
    ['en', 'EduFest hall'],
    ['vi', 'Hội trường EduFest'],
  ] as const) {
    const html = renderToString(
      <Visitor language={language} booths={booths} />
    );
    expect(html).toContain(title);
    expect(html).toContain(`lang="${language}"`);
  }
  expect(Object.keys(vi)).toEqual(Object.keys(en));
});
