import { button, h } from './dom.ts';

/**
 * Asks something that has to be answered first, over the page. Null: the person
 * wants neither, with Cancel or Escape.
 */
export function question<Choice extends string>(
  title: string,
  text: string,
  choices: [choice: Choice, text: string][],
  cancel: string
): Promise<Choice | null> {
  return new Promise((resolve) => {
    const before = document.activeElement;
    const end = (choice: Choice | null) => {
      if (!dialog.isConnected) return;
      dialog.remove();
      if (before instanceof HTMLElement) before.focus();
      resolve(choice);
    };
    const dialog = h(
      'dialog',
      {
        class: 'question',
        'aria-labelledby': 'question-title',
        'aria-describedby': 'question-text',
        // Escape.
        close: () => end(null),
      },
      h('h2', { id: 'question-title' }, title),
      h('p', { id: 'question-text' }, text),
      h(
        'div',
        { class: 'question-foot' },
        button(cancel, () => end(null), { kind: 'plain' }),
        ...choices.map(([choice, name], at) =>
          button(name, () => end(choice), {
            kind: at === choices.length - 1 ? 'main' : '',
            ...(at === choices.length - 1 && { autofocus: true }),
          })
        )
      )
    );
    document.body.append(dialog);
    dialog.showModal();
  });
}
