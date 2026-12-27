/**
 * Marks the page while the person moves with Tab, for src/ui/focus.css. A browser shows a field the same way whether it was
 * clicked or reached with Tab. Writing and the pointer end it, so nothing stands around a field while somebody types.
 */
export function startTabFocus(page: Document = document) {
  const root = page.documentElement;
  const end = () => { delete root.dataset.tabbed; };
  const key = ({ key: name }: KeyboardEvent) => {
    if (name === 'Tab') root.dataset.tabbed = '';
    else if (name.length === 1 || ['Enter', 'Backspace', 'Delete', 'Process', 'Unidentified', 'Dead'].includes(name)) end();
  };
  page.addEventListener('keydown', key, true);
  page.addEventListener('pointerdown', end, true);
  return () => { page.removeEventListener('keydown', key, true); page.removeEventListener('pointerdown', end, true); end(); };
}
