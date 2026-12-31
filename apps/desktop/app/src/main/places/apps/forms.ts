import type { PlaceApp } from '../app.ts';
import { array, count, fixed, id, object, text } from './directory-values.ts';

const path = '/api/v1/workspaces/:workspace/forms';
const pageSize = 10;

function required(value: unknown) {
  if (typeof value !== 'string') throw new Error('Missing form text');
  return value;
}

function checkScope(row: Record<string, unknown>, workspace: string) {
  for (const name of ['wsId', 'ws_id']) {
    if (Object.hasOwn(row, name) && row[name] !== workspace)
      throw new Error('Unexpected workspace');
  }
}

function summary(value: unknown, workspace: string) {
  const form = object(value);
  checkScope(form, workspace);
  if (!['published', 'draft', 'closed'].includes(text(form.status))) {
    throw new Error('Unknown form state');
  }
  return fixed(form.id, {
    title: required(form.title),
    description: form.description === null ? '' : required(form.description),
    status: text(form.status),
  });
}

function questions(value: unknown) {
  return array(value)
    .flatMap((item) => {
      const section = object(item);
      const sectionId = id(section.id);
      return [
        required(section.title),
        text(section.description),
        ...array(section.questions).flatMap((entry) => {
          const question = object(entry);
          id(question.id);
          if (
            question.sectionId !== sectionId ||
            typeof question.required !== 'boolean'
          )
            throw new Error('Unexpected question');
          return [
            required(question.title) + (question.required === true ? ' *' : ''),
            text(question.description),
            ...array(question.options).map((option) => {
              const choice = object(option);
              id(choice.id);
              return '• ' + required(choice.label);
            }),
          ];
        }),
      ];
    })
    .filter(Boolean);
}

function response(value: unknown, workspace: string, form: string) {
  const record = object(value);
  checkScope(record, workspace);
  for (const key of ['formId', 'form_id']) {
    if (Object.hasOwn(record, key) && record[key] !== form)
      throw new Error('Unexpected form');
  }
  const pairs = Object.values(object(record.answers)).map((item) => {
    const answer = object(item);
    return [required(answer.label), required(answer.value)];
  });
  return {
    kind: 'response',
    ...fixed(record.id, { answers: JSON.stringify(pairs) }),
  };
}

export const forms: PlaceApp = {
  app: 'forms',
  routes: {
    forms: { method: 'GET', on: 'forms', path },
    form: {
      method: 'GET',
      on: 'forms',
      path: `${path}/:form`,
      parts: { form: 'id' },
    },
    responses: {
      method: 'GET',
      on: 'forms',
      path: `${path}/:form/responses`,
      parts: { form: 'id' },
      query: { page: 'count', pageSize: 'count' },
    },
  },
  lists: {
    forms: {
      given: {},
      async run(ask) {
        const reply = object(await ask('forms'));
        const rows = array(reply.items).map((item) => ({
          kind: 'form',
          ...summary(item, ask.workspace),
        }));
        return { rows, next: null };
      },
    },
    responses: {
      given: { form: 'id', from: 'count' },
      async run(ask, given) {
        const from = count(given.from);
        if (from % pageSize) throw new Error('Invalid page');
        const reply = object(
          await ask('responses', {
            form: id(given.form),
            page: from / pageSize + 1,
            pageSize,
          })
        );
        const rows = array(reply.records).map((item) =>
          response(item, ask.workspace, id(given.form))
        );
        const total = count(reply.total);
        if (
          (rows.length > 0 && from + rows.length > total) ||
          rows.length > pageSize ||
          (rows.length < pageSize && from + rows.length < total)
        ) {
          throw new Error('Incomplete answers');
        }
        return {
          rows,
          next: from + pageSize < total ? String(from + pageSize) : null,
        };
      },
    },
  },
  kinds: {
    form: {
      notices: 'app',
      async load(ask, key) {
        const form = object(object(await ask('form', { form: id(key) })).form);
        const row = summary(form, ask.workspace);
        if (row.id !== key || form.wsId !== ask.workspace)
          throw new Error('Unexpected form');
        return fixed(key, {
          ...row.fields,
          lines: JSON.stringify(questions(form.sections)),
        });
      },
    },
  },
};
