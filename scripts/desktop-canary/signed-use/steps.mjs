// What a person does in each app, and what has to be there after the restart.
// Every text is made up. The verbs are explained in `use.mjs`.

/**
 * How macOS reads the tile of an app: its name and its line, as "Forms Build
 * forms". What a person types into the search has no line, and the mark beside
 * the tile has a dot behind the name.
 */
export const tileWords = (name) => `^${name} (?!·)`;
/**
 * An empty day on Home. Private versions always show the app's own Home, which
 * says it in other words than the older one.
 */
export const EMPTY_DAY = '^Nothing planned (?:for )?today';
/** An entry in the sidebar, which has a second line only in some apps. */
export const rowWords = (name) => `^${name}(?: |$)`;

/** Behind the first text in the same field, right before the app quits. */
const FIRST = 'first words 123';
const SECOND = ' second words 456';
const BOTH = `^${FIRST}${SECOND}$`;
const SAVED = ['saved'];

/** Cells are 96 wide and 24 high. The numbers of the rows come before A. */
const GRID = '^Sheet 1$';
const B1 = ['at', GRID, '190', '40'];
const B2 = ['at', GRID, '190', '64'];

/** Its second line tells the document in the sidebar from its own title. */
const GUIDE = `^Guide one ${FIRST}`;
/** At the end of an entry, which is 231 wide and 48 high. */
const DOTS = ['at', GUIDE, '215', '24'];

export const APPS = {
  forms: {
    name: 'Forms',
    isOpen: '^New form$',
    write: [
      ['press', '^New form$'],
      ['click', '^Form title$'],
      ['type', 'Survey one'],
      ['wait', '^Survey one$'],
      ['click', '^Description$'],
      ['type', FIRST],
      SAVED,
      ['focus', `${FIRST}$`],
    ],
    last: SECOND,
    find: [
      ['see', rowWords('Survey one')],
      ['press', rowWords('Survey one')],
    ],
    both: [['see', BOTH]],
    /** What the control has to read in this field: the first text alone. */
    lost: [
      ['click', '^Description$'],
      ['focus', `^${FIRST}$`],
    ],
  },
  cms: {
    name: 'CMS',
    isOpen: '^New section$',
    write: [
      ['press', '^New section$'],
      ['click', '^Name$'],
      ['type', 'Tea'],
      ['press', '^Create$'],
      ['press', '^New content$'],
      ['click', '^Title$'],
      ['type', 'Tea one'],
      ['wait', '^Tea one$'],
      ['click', '^Main body$'],
      ['type', FIRST],
      SAVED,
      ['focus', `${FIRST}$`],
    ],
    last: SECOND,
    find: [
      ['see', rowWords('Tea')],
      ['press', rowWords('Tea')],
      ['see', rowWords('Tea one')],
      ['press', rowWords('Tea one')],
    ],
    both: [['see', BOTH]],
  },
  sheets: {
    name: 'Sheets',
    isOpen: '^New sheet$',
    write: [
      ['press', '^New sheet$'],
      ['click', '^Title$'],
      ['type', 'Costs one'],
      ['wait', '^Costs one$'],
      B1,
      ['wait', '^B1$'],
      ['type', 'first 123\n'],
      SAVED,
      B2,
      ['wait', '^B2$'],
    ],
    // Without Return, so the cell is still being written.
    last: 'second 456',
    find: [
      ['see', rowWords('Costs one')],
      ['press', rowWords('Costs one')],
    ],
    both: [
      B1,
      ['wait', '^B1$'],
      ['see', '^first 123$'],
      B2,
      ['wait', '^B2$'],
      ['see', '^second 456$'],
    ],
  },
  slides: {
    name: 'Slides',
    isOpen: '^New slides$',
    write: [
      ['press', '^New slides$'],
      ['click', '^Title$'],
      ['type', 'Talk one'],
      ['wait', '^Talk one$'],
      // In a small window another part covers this field, but it gets the keys.
      ['press', '^Write your slides in Markdown'],
      ['type', '# first 123'],
      SAVED,
      ['focus', '^# first 123$'],
    ],
    last: '\n\n---\n\n# second 456',
    find: [
      ['see', rowWords('Talk one')],
      ['press', rowWords('Talk one')],
    ],
    both: [['see', '^# first 123\\n\\n---\\n\\n# second 456$']],
  },
  whiteboards: {
    name: 'Whiteboards',
    isOpen: '^New whiteboard$',
    write: [
      ['press', '^New whiteboard$'],
      ['click', '^Title$'],
      ['type', 'Board one'],
      ['wait', '^Board one$'],
      // An empty spot, then T for a text, then the place of the text.
      ['spot', '0.6', '0.4'],
      ['type', 't'],
      ['spot', '0.6', '0.4'],
      ['type', 'first 123'],
      ['key', 'escape'],
      SAVED,
      ['type', 't'],
      ['spot', '0.6', '0.65'],
    ],
    last: 'second 456',
    find: [
      ['see', rowWords('Board one')],
      ['press', rowWords('Board one')],
      ['pause'],
      ['spot', '0.8', '0.5'],
    ],
    // The board is one picture without words, so its own copy is read.
    both: [['copied', 'first 123', 'second 456']],
  },
  docs: {
    name: 'Docs',
    isOpen: '^New document$',
    write: [
      ['press', '^New document$'],
      ['click', '^Title$'],
      ['type', 'Guide one'],
      ['wait', '^Guide one$'],
      ['click', '^Text of the document$'],
      ['type', FIRST],
      SAVED,
      // The dots come once the mouse is there. They open a menu of macOS, whose
      // first line is "New page inside".
      DOTS,
      DOTS,
      ['pause'],
      ['key', 'down'],
      ['key', 'enter'],
      ['pause'],
      ['click', '^Title$'],
      ['type', 'Inside one'],
      ['wait', '^Inside one$'],
      SAVED,
      ['press', GUIDE],
      ['pause'],
      ['click', `^${FIRST}$`],
      ['key', 'end'],
      ['focus', `${FIRST}$`],
    ],
    last: SECOND,
    find: [
      ['see', GUIDE],
      ['unfold', rowWords('Inside one'), GUIDE],
      ['see', rowWords('Inside one')],
      ['press', GUIDE],
    ],
    both: [['see', BOTH]],
  },
};
