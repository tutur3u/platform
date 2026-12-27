/**
 * A form as Tuturuuu Forms writes it: `{ format: 1, form: {...} }`, with the
 * title beside it. The page checks every question; this looks at the frame, so
 * that the file never holds something that is no form.
 */
export const FORM_FORMAT = 1;
/** What a form may consist of. Answers are not among it, so none can be kept. */
const PARTS = new Set([
  'description',
  'status',
  'accessMode',
  'openAt',
  'closeAt',
  'maxResponses',
  'theme',
  'settings',
  'seo',
  'sections',
  'logicRules',
]);
const DEEPEST = 20;

type Given = Record<string, unknown>;
const isObject = (value: unknown): value is Given =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function object(value: unknown, what: string): Given {
  if (!isObject(value)) throw new Error(`${what} is not built like one`);
  return value;
}
function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`no list of ${what}`);
  return value;
}
function words(value: unknown, what: string): string {
  if (typeof value !== 'string') throw new Error(`${what} without a text`);
  return value;
}

function notTooDeep(value: unknown, depth = 0): void {
  if (typeof value !== 'object' || value === null) return;
  if (depth >= DEEPEST) throw new Error('too deep');
  for (const one of Object.values(value)) notTooDeep(one, depth + 1);
}

/**
 * The form as it is kept, and what somebody reads in it, for the search.
 * `clean` repairs each text. Throws if it is no form.
 */
export function readForm(
  given: unknown,
  longest: number,
  clean: (text: string) => string
): { content: string; text: string } {
  const json = typeof given === 'string' ? given : JSON.stringify(given);
  if (typeof json !== 'string' || json.length > longest)
    throw new Error('too long');
  const root = object(
    JSON.parse(json, (_name, value) =>
      typeof value === 'string' ? clean(value) : value
    ),
    'the form'
  );
  if (Object.keys(root).sort().join() !== 'form,format')
    throw new Error('something beside the form');
  if (root.format !== FORM_FORMAT) throw new Error('another format');
  notTooDeep(root);
  const form = object(root.form, 'the form');
  if (Object.keys(form).some((name) => !PARTS.has(name)))
    throw new Error('a part that no form has');
  if (form.status !== 'draft') throw new Error('no draft');
  const lines = [words(form.description, 'a form')];
  const sections = list(form.sections, 'sections');
  if (sections.length === 0) throw new Error('no section');
  for (const one of sections) {
    const section = object(one, 'a section');
    lines.push(words(section.title, 'a section'));
    lines.push(words(section.description, 'a section'));
    for (const two of list(section.questions, 'questions')) {
      const question = object(two, 'a question');
      words(question.type, 'a question');
      lines.push(words(question.title, 'a question'));
      lines.push(words(question.description, 'a question'));
      for (const three of list(question.options, 'choices'))
        lines.push(words(object(three, 'a choice').label, 'a choice'));
    }
  }
  list(form.logicRules, 'rules');
  const text = lines.filter((line) => line.trim()).join('\n');
  const content = JSON.stringify(root);
  // Written again it can be longer: 1e20 becomes a one with twenty zeros.
  if (content.length > longest) throw new Error('too long');
  return { content, text };
}
