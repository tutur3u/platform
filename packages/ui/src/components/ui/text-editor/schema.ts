import { getSchema } from '@tiptap/core';
import { getEditorExtensions } from './extensions';

export function getRichTextSchema() {
  return getSchema(getEditorExtensions());
}

const schema = getRichTextSchema();

export function validateRichTextContent(content: unknown) {
  const node = schema.nodeFromJSON(content);
  node.check();
  const canonical = node.toJSON();
  if (node.type !== schema.topNodeType)
    throw new Error('Unsupported Docs content');
  return canonical;
}

/** The subset of the TipTap schema needed by the Worker to validate JSON. */
export function richTextValidationSpec() {
  const nodes: Record<string, unknown> = {};
  const marks: Record<string, unknown> = {};
  schema.spec.nodes.forEach(
    (name, { attrs, content, group, inline, marks: allowedMarks }) => {
      nodes[name] = { attrs, content, group, inline, marks: allowedMarks };
    }
  );
  schema.spec.marks.forEach((name, { attrs, excludes, group }) => {
    marks[name] = { attrs, excludes, group };
  });
  return JSON.parse(JSON.stringify({ nodes, marks }));
}
