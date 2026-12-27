import {
  type AnyExtension,
  Extension,
  getSchema,
  type JSONContent,
  Mark,
  mergeAttributes,
  Node,
} from '@tiptap/core';
import {
  Details,
  DetailsContent,
  DetailsSummary,
} from '@tiptap/extension-details';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { StarterKit } from '@tiptap/starter-kit';
import { colour, mayLink } from './clean';
import { KEPT_BLOCK, KEPT_INLINE, KEPT_MARKS, keptOf, MORE } from './kept';

/** The words in the text itself. */
export interface TextWords {
  placeholder: string;
  open: string;
  close: string;
  done: (text: string) => string;
  /** What stands for a part that this page can't show. */
  kept: (node: JSONContent) => string;
}
const NO_WORDS: TextWords = {
  placeholder: '',
  open: '',
  close: '',
  done: (text) => text,
  kept: () => '',
};

/** The web writes this into each link, so a link made here looks right there. */
const WEB_LINK =
  'text-dynamic-cyan hover:text-dynamic-cyan/80 underline cursor-pointer transition-colors';

const style = (name: string, value: unknown) =>
  colour(value) ? { style: `${name}: ${colour(value)}` } : {};
const read = (name: string) => (element: HTMLElement) =>
  colour(element.style.getPropertyValue(name));
const coloured = (attribute: string, property: string) => ({
  default: null,
  parseHTML: read(property),
  renderHTML: (attributes: Record<string, unknown>) =>
    style(property, attributes[attribute]),
});

const TextStyle = Mark.create({
  name: 'textStyle',
  priority: 101,
  parseHTML: () => [
    {
      tag: 'span',
      consuming: false,
      getAttrs: (element) =>
        read('color')(element) || read('background-color')(element)
          ? null
          : false,
    },
  ],
  addAttributes: () => ({
    color: coloured('color', 'color'),
    backgroundColor: coloured('backgroundColor', 'background-color'),
  }),
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
});
const Highlight = Mark.create({
  name: 'highlight',
  parseHTML: () => [{ tag: 'mark' }],
  addAttributes: () => ({
    color: coloured('color', 'background-color'),
    textColor: coloured('textColor', 'color'),
  }),
  renderHTML: ({ HTMLAttributes }) => ['mark', HTMLAttributes, 0],
});
const Subscript = Mark.create({
  name: 'subscript',
  parseHTML: () => [{ tag: 'sub' }],
  renderHTML: () => ['sub', 0],
});
const Superscript = Mark.create({
  name: 'superscript',
  parseHTML: () => [{ tag: 'sup' }],
  renderHTML: () => ['sup', 0],
});

const SIDES = ['left', 'center', 'right', 'justify'];
const TextAlign = Extension.create({
  name: 'textAlign',
  addGlobalAttributes: () => [
    {
      types: ['heading', 'paragraph'],
      attributes: {
        textAlign: {
          default: null,
          parseHTML: (element) =>
            SIDES.includes(element.style.textAlign)
              ? element.style.textAlign
              : null,
          renderHTML: ({ textAlign }) =>
            SIDES.includes(textAlign as string)
              ? { style: `text-align: ${textAlign}` }
              : {},
        },
      },
    },
  ],
});

/** A task can be open, done or half done, as on the web. */
const Task = TaskItem.extend({
  addAttributes: () => ({
    checked: {
      default: false,
      keepOnSplit: false,
      parseHTML: (element: HTMLElement) => {
        const checked = element.getAttribute('data-checked');
        return checked === 'indeterminate'
          ? checked
          : checked === '' || checked === 'true';
      },
      renderHTML: ({ checked }: Record<string, unknown>) => ({
        'data-checked': String(checked),
      }),
    },
  }),
  addNodeView() {
    const make = this.parent?.();
    if (!make) return null;
    return (props) => {
      const view = make(props);
      const box = (view.dom as HTMLElement).querySelector('input');
      const show = ({ attrs }: typeof props.node) => {
        if (box)
          Object.assign(box, {
            checked: attrs.checked === true,
            indeterminate: attrs.checked === 'indeterminate',
          });
      };
      show(props.node);
      const update = view.update?.bind(view);
      return Object.assign(view, {
        update(...given: Parameters<NonNullable<typeof update>>) {
          const did = update?.(...given) ?? false;
          if (did) show(given[0]);
          return did;
        },
      });
    };
  },
});

const Summary = DetailsSummary.extend({
  addAttributes: () => ({
    level: {
      default: null,
      parseHTML: (element: HTMLElement) =>
        [1, 2, 3].find(
          (level) => String(level) === element.dataset.headingLevel
        ) ?? null,
      renderHTML: ({ level }: Record<string, unknown>) =>
        level ? { 'data-heading-level': String(level) } : {},
    },
  }),
});

const kept = (name: string, inline: boolean, words: TextWords) =>
  Node.create({
    name,
    inline,
    group: inline ? 'inline' : 'block',
    atom: true,
    selectable: true,
    draggable: !inline,
    addAttributes: () => ({ node: { default: null, rendered: false } }),
    renderHTML: ({ node, HTMLAttributes }) => [
      inline ? 'span' : 'div',
      mergeAttributes(HTMLAttributes, { class: 'text-kept' }),
      words.kept(keptOf(node)),
    ],
  });
const KeptMarks = Mark.create({
  name: KEPT_MARKS,
  excludes: '',
  addAttributes: () => ({ marks: { default: null, rendered: false } }),
  renderHTML: () => ['span', 0],
});

/** The parts of the web's editor that hold text, with the same names and values. All others are kept; see `kept.ts`. */
function parts(words: TextWords): AnyExtension[] {
  return [
    StarterKit.configure({
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        defaultProtocol: 'https',
        HTMLAttributes: {
          class: WEB_LINK,
          rel: 'noopener noreferrer',
          target: '_blank',
        },
        isAllowedUri: (address) => mayLink(address),
      },
    }),
    TextAlign,
    TextStyle,
    Highlight,
    Subscript,
    Superscript,
    Details.configure({
      persist: true,
      renderToggleButton: ({ element, isOpen }) => {
        element.className = 'text-toggle';
        element.setAttribute('aria-label', isOpen ? words.close : words.open);
        element.setAttribute('aria-expanded', String(isOpen));
      },
    }),
    Summary,
    DetailsContent,
    TaskList,
    Task.configure({
      nested: true,
      a11y: {
        checkboxLabel: (node) => words.done(node.firstChild?.textContent ?? ''),
      },
    }),
    TableKit.configure({ table: { resizable: false } }),
    kept(KEPT_BLOCK, false, words),
    kept(KEPT_INLINE, true, words),
    KeptMarks,
    Placeholder.configure({ placeholder: words.placeholder }),
  ];
}

export function extensions(words: TextWords = NO_WORDS): AnyExtension[] {
  const all = parts(words);
  const nodes = Object.keys(getSchema(all).nodes).filter(
    (name) => name !== 'text' && name !== KEPT_BLOCK && name !== KEPT_INLINE
  );
  return [
    ...all,
    Extension.create({
      name: 'moreAttributes',
      addGlobalAttributes: () => [
        {
          types: nodes,
          attributes: {
            [MORE]: { default: null, rendered: false, keepOnSplit: false },
          },
        },
      ],
    }),
  ];
}

let shared: ReturnType<typeof getSchema> | undefined;
export const textSchema = () => (shared ??= getSchema(extensions()));
