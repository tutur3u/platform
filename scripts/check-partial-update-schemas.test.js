const test = require('node:test');
const assert = require('node:assert/strict');

const {
  collectPartialDefaults,
  findPartialDefaults,
} = require('./check-partial-update-schemas.js');

const FILE = 'apps/example/src/schemas.ts';
const OTHER = 'apps/example/src/route.ts';

const find = (...sources) =>
  findPartialDefaults(
    new Map(sources.map((source, index) => [[FILE, OTHER][index], source]))
  );

const SCHEMA = `const createSchema = z.object({
  name: z.string().min(1),
  status: z.enum(['draft', 'live']).default('draft'),
});`;

test('reports an edit schema that keeps field defaults', () => {
  for (const source of [
    `${SCHEMA}\nconst edit = createSchema.partial();`,
    `${SCHEMA}\nconst edit = createSchema\n  .omit({ name: true })\n  .partial();`,
    `${SCHEMA}\nconst edit = createSchema.partial().extend({ id: z.string() });`,
    `${SCHEMA}\nconst edit = z.object({ ...createSchema.shape }).partial();`,
    `${SCHEMA}\nfunction f(body) {\n  return createSchema.partial().safeParse(body);\n}`,
    "const status = z.string().default('draft');\nconst edit = z.object({ status }).partial();",
    "const pattern = /['\"]/;\nconst edit = z.object({ status: z.string().default('a') }).partial();",
  ]) {
    const findings = find(source);
    assert.equal(findings.length, 1, source);
    assert.match(findings[0], /: status$/);
  }
});

test('follows a schema imported from another file', () => {
  assert.deepEqual(
    find(
      `export ${SCHEMA}`,
      "import { createSchema } from './schemas';\ncreateSchema.partial().parse(body);"
    ),
    [`${OTHER}:2: status`]
  );
});

test('accepts edit schemas without defaults', () => {
  for (const source of [
    `${SCHEMA}\nconst edit = partialUpdate(createSchema);`,
    `${SCHEMA}\nconst edit = createSchema.omit({ status: true }).partial();`,
    `${SCHEMA}\nconst edit = createSchema.pick({ name: true }).partial();`,
    `${SCHEMA}\nconst edit = createSchema.extend({ status: z.string() }).partial();`,
    'const edit = z.object({ name: z.string() }).partial();',
    `${SCHEMA}\n// createSchema.partial() keeps the defaults.`,
    `${SCHEMA}\nconst note = 'createSchema.partial()';`,
  ]) {
    assert.deepEqual(find(source), [], source);
  }
});

test('the repository has no edit schema that keeps defaults', () => {
  assert.deepEqual(collectPartialDefaults(), []);
});
