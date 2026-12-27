import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import { leadsToSearch } from '../src/ui/app/settings/slash';

const { document } = parseHTML(`<!doctype html><html><body>
  <section role="dialog" id="settings">
    <button id="button">Peach</button>
    <button id="shut" role="combobox" aria-expanded="false">Language</button>
    <button id="open" role="combobox" aria-expanded="true">Language</button>
    <button id="menu" aria-haspopup="menu" aria-expanded="true">More</button>
    <button id="fold" aria-expanded="true">Customize</button>
    <input id="input"><textarea id="text"></textarea>
    <div role="dialog"><button id="box">Delete</button></div>
  </section>
  <div role="listbox"><div id="option" role="option">English</div></div>
</body></html>`);
const at = (id: string) => document.getElementById(id) as unknown as Element;
const leads = (id: string) => leadsToSearch(at(id), at('settings'));

test('"/" leads to the search from the page, but not while something is open or written', () => {
  for (const id of ['settings', 'button', 'shut', 'fold'])
    expect([id, leads(id)]).toEqual([id, true]);
  // The list is open, and its button may still have the keyboard.
  for (const id of ['open', 'menu', 'option', 'box', 'input', 'text'])
    expect([id, leads(id)]).toEqual([id, false]);
});
