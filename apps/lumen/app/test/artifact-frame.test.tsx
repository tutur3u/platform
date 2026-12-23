import { expect, test } from 'bun:test';
import { useEffect } from 'react';
import { browserPage, eventually, rest } from './browser-page';

const page = browserPage();
// A table that is being written scrolls to its last row, which this page can't do.
Object.assign((page as unknown as { HTMLElement: { prototype: object } }).HTMLElement.prototype, { scrollTo() {} });
const TEXT = 'Before the table.\n\n| Site | Days |\n| --- | --- |\n| Rạch Lụa | 12 |\n| Hòn Giấy | 9 |\n\nAfter it.';

test('a table in an answer has a frame that is named by its place, and tells what was pressed', async () => {
  const [{ createRoot }, { default: Renderer }, { ArtifactContext }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('../src/ui/components/markdown-renderer'), import('../src/ui/components/artifact-frame'), import('../src/ui/i18n'),
  ]);
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as never);
  const told: unknown[] = [];
  const show = (artifacts: object | null, streaming = false) => app.render(<I18nProvider><ArtifactContext value={artifacts}><Renderer text={TEXT} streaming={streaming} /></ArtifactContext></I18nProvider>);
  const frame = () => element.querySelector('[data-artifact]');
  const click = (target: Element | null) => target!.dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true }) as never);

  // Text of a record or a question has none.
  show(null);
  await eventually(() => element.querySelector('table') !== null);
  expect(frame()).toBeNull();

  show({ shown: {}, hold: () => told.push('hold'), keep: (item: string, open: boolean) => told.push([item, open]) });
  await eventually(() => frame()?.querySelector('table') !== null && frame() !== null);
  const id = `table-${TEXT.indexOf('| Site')}`;
  expect(frame()!.getAttribute('data-artifact')).toBe(id);
  const line = frame()!.querySelector('.artifact-toggle')!;
  expect(line.textContent).toBe('Site, Days2 rows');
  click(line as never);
  await eventually(() => line.getAttribute('aria-expanded') === 'false');
  expect(element.querySelector('table')).toBeNull();
  expect(element.textContent).toContain('After it.');
  expect(told).toEqual(['hold', [id, false]]);
  app.render(null);
  await rest();

  // Closed on an earlier visit.
  show({ shown: { [id]: false } });
  await eventually(() => frame() !== null);
  expect(element.querySelector('table')).toBeNull();
  app.render(null);
  await rest();

  // While the answer is written the line is there, and nothing in it can be pressed.
  show({ live: true }, true);
  await eventually(() => element.querySelector('table') !== null);
  expect([...frame()!.querySelectorAll('.artifact-line button')].map((button) => button.hasAttribute('disabled'))).toEqual([true]);
  app.unmount();
  await rest();
});

test('what is shown is made when it opens and removed when it closes', async () => {
  const [{ createRoot }, { ArtifactFrame }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('../src/ui/components/artifact-frame'), import('../src/ui/i18n'),
  ]);
  const element = page.document.createElement('div');
  page.document.body.append(element);
  const app = createRoot(element as never);
  const life: string[] = [];
  const Shown = () => { useEffect(() => { life.push(element.querySelector('p') ? 'in the page' : 'nowhere'); return () => { life.push('gone'); }; }, []); return <p>Shown</p>; };
  app.render(<I18nProvider><ArtifactFrame id="file-1" icon={() => null} title="Plan" start="closed" tools={<i>Tool</i>}><Shown /></ArtifactFrame></I18nProvider>);
  await eventually(() => element.querySelector('.artifact-toggle') !== null);
  expect(life).toEqual([]);
  expect(element.querySelector('i')).toBeNull();
  const line = element.querySelector('.artifact-toggle')!;
  const press = () => line.dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true }) as never);
  press();
  await eventually(() => life.length === 1);
  expect(life).toEqual(['in the page']);
  expect(element.querySelector('i')).not.toBeNull();
  press();
  await eventually(() => life.length === 2);
  expect(element.querySelector('p')).toBeNull();
  app.unmount();
  await rest();
  element.remove();
});
