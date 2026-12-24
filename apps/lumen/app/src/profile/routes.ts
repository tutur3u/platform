import { z } from 'zod';
import { type RecordData, RECORD_ID } from '../domain/fields';
import { LumenError } from '../errors';
import type { Route, RouteRequest } from '../server/router';
import { ORGANIZATION_FIELDS } from './organizations';
import type { ProfileFill, Who } from './service';
import { FILL_FIELDS, ORGANIZATION_FILL, RELATIONSHIPS } from './types';
import { asWritten, returning } from '../secrets/hidden';

const field = z.enum([...new Set([...FILL_FIELDS, ...ORGANIZATION_FILL])]);
const fields = z.array(field).min(1).max(FILL_FIELDS.length + ORGANIZATION_FILL.length).transform((items) => [...new Set(items)]);
const key = z.string().regex(/^[0-9a-f]{64}$/);
const start = z.strictObject({
  fields, locale: z.enum(['en', 'vi']), provider: z.string().min(1).max(60).optional(), model: z.string().min(1).max(200).optional(),
  keys: z.strictObject({ role: key, about: key, goals: key, focus: key, preferences: key }).partial().optional(),
});
const options = z.strictObject({ chats: z.boolean() });
const leave = z.strictObject({ key: z.string().regex(/^(?:(?:memory|chat|dataset):)?[A-Za-z0-9][A-Za-z0-9-]{0,79}$/), out: z.boolean() });
const text = z.string().max(20_000);
const accept = z.strictObject({ items: z.array(z.strictObject({ field, text: text.trim().min(1), before: text, at: z.number().int().positive().optional() })).min(1).max(FILL_FIELDS.length + ORGANIZATION_FILL.length)
  .refine((items) => new Set(items.map((item) => item.field)).size === items.length) });
const only = z.strictObject({ fields });

const id = z.string().regex(RECORD_ID);
const name = z.string().trim().min(1).max(200);
/** What each value may be is checked with the dataset's own fields. */
const organization = z.strictObject(Object.fromEntries(ORGANIZATION_FIELDS.map(({ key: part }) => [part, part === 'name' ? name.optional() : text.nullable().optional()])));
const choice = z.strictObject({ primary: id.nullable(), project: z.union([z.literal('primary'), z.literal('none'), id]) }).partial();
const relationship = z.enum(RELATIONSHIPS);
const several = z.strictObject({ names: z.array(name).min(1).max(50), answer: z.enum(['yes', 'no']), relationship: relationship.optional() }).refine((input) => input.answer === 'yes' || !input.relationship);
const links = z.strictObject({ records: z.array(id).min(1).max(200) });
const made = z.strictObject({ made: z.array(z.strictObject({ id, revision: z.number().int() })).min(1).max(200) });
const answer = z.union([
  z.strictObject({ name, answer: z.literal('yes'), relationship: relationship.optional() }),
  z.strictObject({ name, answer: z.enum(['no', 'ask']) }),
  z.strictObject({ name, answer: z.enum(['same', 'apart']), id }),
]);

function valid<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new LumenError('invalid_request');
  return result.data;
}

/**
 * Only `start` asks a model to write, and only then does anything of the person's go to it. `plan` can ask the search index
 * for records close to a fixed phrase, such as "What I am working on now".
 */
export function profileRoutes(fill: ProfileFill): Route[] {
  const organizations = '/api/profile/organizations';
  return [
    { method: 'GET', path: '/api/profile/connected', handle: () => fill.connected() },
    ...filling(fill, '/api/profile/fill', () => 'me'),
    ...filling(fill, `${organizations}/:id/fill`, ({ params }) => valid(id, params.id)),
    { method: 'GET', path: organizations, handle: () => fill.listOrganizations() },
    { method: 'GET', path: `${organizations}/find`, handle: () => fill.find() },
    { method: 'POST', path: organizations, bodyLimit: 1_024, handle: ({ body }) => fill.saveOrganization(null, valid(z.strictObject({ name, relationship: relationship.optional() }), body)) },
    { method: 'PUT', path: `${organizations}/chosen`, bodyLimit: 1_024, handle: ({ body }) => fill.choose(valid(choice, body)) },
    { method: 'POST', path: `${organizations}/answer`, bodyLimit: 2_048, handle: ({ body }) => { const input = valid(answer, body); return fill.answer(input.name, input.answer, { ...('id' in input && { id: input.id }), ...('relationship' in input && { relationship: input.relationship }) }); } },
    { method: 'POST', path: `${organizations}/answers`, bodyLimit: 50_000, handle: ({ body }) => { const input = valid(several, body); return fill.answerAll(input.names, input.answer, input.relationship); } },
    { method: 'GET', path: `${organizations}/:id/links`, handle: ({ params }) => fill.unlinkedTo(valid(id, params.id)) },
    { method: 'POST', path: `${organizations}/:id/links`, bodyLimit: 32_768, handle: ({ params, body }) => fill.linkTo(valid(id, params.id), valid(links, body).records) },
    { method: 'POST', path: `${organizations}/:id/links/undo`, bodyLimit: 32_768, handle: ({ params, body }) => fill.unlinkFrom(valid(id, params.id), valid(made, body).made) },
    { method: 'PUT', path: `${organizations}/:id`, bodyLimit: 400_000, handle: ({ params, body }) => asWritten(() => fill.saveOrganization(valid(id, params.id), valid(organization, body) as RecordData)) },
    { method: 'GET', path: `${organizations}/:id/connected`, handle: ({ params }) => fill.connectedTo(valid(id, params.id)) },
  ];
}

function filling(fill: ProfileFill, path: string, who: (request: RouteRequest) => Who): Route[] {
  return [
    { method: 'GET', path, handle: (request) => fill.state(who(request)) },
    // What may be read is one choice for the profile and every organization.
    { method: 'PUT', path: `${path}/options`, bodyLimit: 16_384, handle: (request) => { fill.configure(valid(options, request.body)); return fill.state(who(request)); } },
    { method: 'POST', path: `${path}/leave`, bodyLimit: 1_024, handle: (request) => { const input = valid(leave, request.body); fill.leave(input.key, input.out); return fill.state(who(request)); } },
    { method: 'POST', path: `${path}/plan`, bodyLimit: 2_048, handle: (request) => fill.plan(who(request), valid(start, request.body), request.signal) },
    { method: 'POST', path: `${path}/start`, bodyLimit: 2_048, handle: (request) => { fill.start(who(request), valid(start, request.body)); return fill.state(who(request)); } },
    { method: 'DELETE', path, handle: (request) => { fill.cancel(who(request)); return fill.state(who(request)); } },
    { method: 'POST', path: `${path}/accept`, bodyLimit: 400_000, handle: (request) => { fill.accept(who(request), valid(accept, request.body).items); return fill.state(who(request)); } },
    { method: 'POST', path: `${path}/skip`, bodyLimit: 1_024, handle: (request) => { fill.skip(who(request), valid(only, request.body).fields); return fill.state(who(request)); } },
    { method: 'POST', path: `${path}/undo`, bodyLimit: 1_024, handle: (request) => { returning(request.query, () => fill.undo(who(request), valid(only, request.body).fields)); return fill.state(who(request)); } },
  ];
}
