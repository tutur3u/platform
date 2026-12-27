import { expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { I18nProvider } from '../src/ui/i18n';
import { Builder } from '../src/ui/routes/forms/builder';
import type { Draft } from '../src/ui/routes/forms/draft';
import { problemsOf } from '../src/ui/routes/forms/draft';
import { WordsField } from '../src/ui/routes/forms/fields';
import { QUESTIONS } from '../src/ui/routes/forms/kinds';
import { TryOutView } from '../src/ui/routes/forms/try-out';
import { toWords } from '../src/ui/routes/forms/words';
import { full, words } from './forms-help';

const draw = (screen: ReactNode) => {
  // Bun has no page and no language; the texts ask for both.
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language: 'en' },
  });
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  try {
    return renderToString(<I18nProvider>{screen}</I18nProvider>);
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
};
const without = (settings: Partial<Draft['settings']>) => {
  const draft = full();
  return { ...draft, settings: { ...draft.settings, ...settings } };
};

test('the builder shows every question', () => {
  const draft = full();
  const html = draw(
    <Builder
      draft={draft}
      problems={problemsOf(draft)}
      words={words}
      onChange={() => {}}
    />
  );
  for (const kind of QUESTIONS) expect(html).toContain(`A ${kind}`);
  expect(html.toLowerCase()).not.toContain('maxlength=');
});
test('trying out shows every kind, and always says that no answer is kept', () => {
  const says = 'aren’t saved or sent';
  const html = draw(
    <TryOutView
      draft={without({ welcomeEnabled: false, displayMode: 'sections' })}
    />
  );
  for (const kind of QUESTIONS) expect(html).toContain(`A ${kind}`);
  expect(html.toLowerCase()).not.toContain('maxlength=');
  expect(html).toContain(says);
  expect(
    draw(<TryOutView draft={without({ welcomeEnabled: true })} />)
  ).toContain(says);
});
test('in a try-out only one button of each screen goes on', () => {
  const draft = without({ welcomeEnabled: false, displayMode: 'sections' });
  const html = draw(<TryOutView draft={draft} />);
  const form = /<form[\s\S]*<\/form>/.exec(html)![0];
  const buttons = form.match(/<button[^>]*>/g)!;
  expect(form).toContain('Keep this order');
  // A button without a type would send the form, and so go on to the next question.
  const types = buttons.map((one) => /type="(\w+)"/.exec(one)?.[1] ?? 'none');
  expect(types.filter((type) => type !== 'button')).toEqual(['submit']);
});
test('a tag that somebody typed stays in the field, also when the question opens anew', () => {
  const field = (value: string, exact = false) =>
    draw(
      <WordsField
        label="Title"
        value={value}
        max={100}
        exact={exact}
        onChange={() => {}}
      />
    );
  const says = 'was formatted on the web';
  const typed = field(toWords('What does <br> do?'));
  expect(typed).toContain('value="What does &lt;br&gt; do?"');
  expect(typed).not.toContain(says);
  const fromWeb = field('<p>What <strong>now</strong>?</p>');
  expect(fromWeb).toContain('value="What now ?"');
  expect(fromWeb).toContain(says);
  // A pattern is no text with formatting, whatever is in it.
  expect(field('<p>.*</p>', true)).toContain('value="&lt;p&gt;.*&lt;/p&gt;"');
});
test('a text from a file never becomes a part of the page', () => {
  const draft = {
    ...without({ welcomeEnabled: true, welcomeDescription: '' }),
    description: '<p>Hello</p><script>bad()</script><img src=x onerror=bad()>',
  };
  const html = draw(<TryOutView draft={draft} />);
  expect(html).toContain('Hello');
  expect(html).not.toMatch(/<script|<img|onerror/);
});
