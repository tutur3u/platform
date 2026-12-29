import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import { renderToStaticMarkup } from 'react-dom/server';
import { change, emptyBook, localDay, type Book } from '../../src/shared/habits';
import { I18nProvider } from '../src/ui/i18n';
import { showDate } from '../src/ui/lib/dates';
import { HabitsPage } from '../src/ui/routes/habits';
import { en, vi } from '../src/ui/routes/habits/words';

function draw(book: Book, language: string) {
  const client = new QueryClient();
  client.setQueryData(['private-habits', ''], { book, revision: '1' });
  const previous = ['navigator', 'document'].map((key) => ({
    key,
    descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
  }));
  try {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language } });
    Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
    return renderToStaticMarkup(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <HabitsPage />
        </QueryClientProvider>
      </I18nProvider>,
    );
  } finally {
    client.clear();
    for (const { key, descriptor } of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

for (const [language, words] of Object.entries({ en, vi })) {
  test(language + ': daily progress and history precede optional rewards', () => {
    const now = new Date();
    const day = localDay(now);
    const book = emptyBook();
    const empty = draw(book, language);
    expect(empty).not.toContain('<h1');
    const { document } = parseHTML(empty);
    const button = document.querySelector('header input[type=date]')?.previousElementSibling;
    expect(button?.localName).toBe('button');
    expect(button?.textContent).toBe(words.date + ' ' + showDate(day, language));
    expect(empty).toContain(words.first);
    expect(empty.indexOf(words.water)).toBeLessThan(empty.indexOf(words.garden));
    expect(empty).toContain(words.start);
    expect(empty).toContain(words.none);
    const partial = change(book, { type: 'add', day, habit: 'water' }, now, 'drink');
    const html = draw(partial, language);
    expect(html).toContain(words.partial);
    expect(html).toContain(words.undo);
    expect(html).toContain(words.edit);
    const full = book.habits.reduce(
      (current, habit) =>
        change(
          current,
          {
            type: 'set',
            day,
            habit: habit.id,
            value: habit.goal,
          },
          now,
          habit.id,
        ),
      partial,
    );
    const complete = draw(full, language);
    expect(complete).toContain('60 XP');
    expect(complete).not.toContain(words.first);
    expect(draw({ ...full, rewardsOff: true }, language)).not.toContain('60 XP');
  });
}
