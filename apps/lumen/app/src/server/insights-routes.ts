import { recordOrLog, recordOrThrow } from '../audit/record';
import type { AuditInput, AuditStore } from '../audit/store';
import { LumenError } from '../errors';
import { budgetCurrency, validBudget } from '../insights/budget';
import type { InsightsService } from '../insights/service';
import type { RetentionService } from '../insights/retention';
import { RETENTION_CATEGORIES, RETENTION_CHOICES } from '../insights/retention-types';
import type { Logger } from '../logs/logger';
import { redactStoredText } from '../secrets/redact';
import type { Route } from './router';

const DAY = 86_400_000;

export function insightsRoutes(insights: InsightsService, audit: AuditStore, retention: RetentionService): Route[] {
  return [
    {
      method: 'GET', path: '/api/insights',
      handle: ({ query }) => {
        const now = Date.now();
        const end = Math.min(Number(query.get('end')) || now, now);
        const start = Math.max(Number(query.get('start')) || end - 30 * DAY, end - 366 * DAY, 0);
        return insights.overview(Math.min(start, end), end, query.get('timezone') ?? undefined);
      },
    },
    {
      method: 'GET', path: '/api/insights/relevance',
      handle: ({ query }) => {
        const end = Date.now();
        const days = Math.min(365, Math.max(1, Math.trunc(Number(query.get('days'))) || 30));
        return insights.relevance(end - days * DAY, end, query.get('collection') ?? undefined);
      },
    },
    { method: 'GET', path: '/api/insights/budget', handle: () => insights.budget() },
    {
      method: 'PUT', path: '/api/insights/budget', bodyLimit: 1024,
      handle: ({ body }) => {
        const currency = body.currency === undefined ? 'USD' : budgetCurrency(body.currency);
        const monthly = body.monthly;
        if (!currency || (monthly !== null && !validBudget(monthly, currency))) throw new LumenError('invalid_setting');
        return insights.saveBudget(monthly, currency);
      },
    },
    {
      method: 'GET', path: '/api/audit',
      handle: ({ query }) => auditPage(audit, query),
    },
    { method: 'GET', path: '/api/audit/verify', handle: () => audit.verify() },
    { method: 'GET', path: '/api/retention', handle: () => retention.list() },
    {
      method: 'POST', path: '/api/retention/preview',
      handle: ({ body }) => {
        const category = RETENTION_CATEGORIES.find((item) => item === body.category);
        const keep = RETENTION_CHOICES.find((choice) => choice === body.keep);
        if (!category || keep === undefined) throw new LumenError('invalid_setting');
        return retention.preview(category, keep);
      },
    },
    { method: 'GET', path: '/api/retention/:id/media', handle: ({ params }) => retention.mediaArchive(params.id!) },
    { method: 'GET', path: '/api/retention/:id/export', handle: ({ params }) => retention.export(params.id!) },
    {
      method: 'POST', path: '/api/retention/:id/confirm',
      handle: ({ params, body }) => {
        if (body.confirm !== true) throw new LumenError('retention_confirmation', 409);
        return retention.confirm(params.id!);
      },
    },
    { method: 'POST', path: '/api/retention/forever', optionalBody: true, handle: ({ body }) => {
      if (body.enabled !== undefined && typeof body.enabled !== 'boolean') throw new LumenError('invalid_setting');
      return retention.keepForever(body.enabled === undefined ? true : body.enabled as boolean);
    } },
    { method: 'POST', path: '/api/retention/compact', optionalBody: true, handle: () => retention.compact() },
  ];
}

/** They only look something up, or remember what is open on the screen, so no data changed. POST and PUT keep other pages from starting them. */
const CHECKS = new Set(['/api/retention/preview', '/api/data/import/preview', '/api/desktop/status', '/api/local-ai/guard/check', '/api/local-ai/engines/lmstudio/check',
  '/api/profile/fill/plan', '/api/profile/organizations/:id/fill/plan', '/api/chat/:id/turns/:turn/shown', '/api/chat/:id/seen',
  '/api/samples/:id/stop', '/api/samples/show', '/api/chat-files/view', '/api/read-again/undo/look', '/api/ai-main/seen']);

/** They add their own lines for what was done, because a press can write a record or only put a card away. A failure is added here. */
const TOLD = new Set(['threads/:threadId/items/:id/:action', 'threads/:threadId/turns/:turnId/act', 'threads/:threadId/turns/:turnId/all', 'threads/:threadId/plans/:id/:action', 'saved/:id/undo'].map((path) => `/api/chat-changes/${path}`));

const safeReference = (value: unknown) => typeof value === 'number' ? String(value)
  : typeof value === 'string' && /^[a-zA-Z0-9:._/-]{1,180}$/.test(value) && redactStoredText(value) === value ? value : null;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The latest lines that fit the filters, of `actions` alone when they are given. */
export function auditPage(audit: AuditStore, query: URLSearchParams, actions?: string[]) {
  return {
    events: audit.list({ q: query.get('q') ?? '', actor: query.get('actor') ?? undefined, after: Number(query.get('start')) || undefined, before: Number(query.get('end')) || undefined, actions }),
    checkpoint: audit.checkpoint(),
  };
}

/** With `projects`, only the user makes the changes, and an address that is not the ID of a project or workspace is not kept. */
export function withAudit(routes: Route[], audit: AuditStore, logger: Pick<Logger, 'log'>, latest: (recordId: string) => number | undefined, projects = false): Route[] {
  const append = recordOrThrow(audit, logger);
  return routes.map((route) => {
    const auditedRead = route.path.endsWith('/export') || route.path.endsWith('/research-export');
    if ((route.method === 'GET' && !auditedRead) || CHECKS.has(route.path)) return route;
    return {
      ...route,
      async handle(request) {
        const reference = safeReference(request.params.id ?? request.params.name);
        const entity = projects && !UUID.test(reference ?? '') ? null : reference;
        const record = entity && route.path.startsWith('/api/records/:id');
        const before = record ? latest(entity) : undefined;
        const actor: AuditInput['actor'] = projects ? 'user' : route.path.endsWith('/import') || request.body.source === 'import' ? 'import'
          : request.body.source === 'generate' || /\/(generate|ask|process|send|embed)(\/|$)/.test(route.path) ? 'model' : 'user';
        const event = { actor, action: `${route.method} ${route.path}`, entity, beforeRef: before ? `version:${before}` : null };
        let result: Awaited<ReturnType<Route['handle']>>;
        try {
          result = await route.handle(request);
        } catch (error) {
          // The person has to read that no key was removed, also when the same busy database refuses this line.
          const add = error instanceof LumenError && error.code === 'key_removal_busy' ? recordOrLog(audit, logger) : append;
          add({ ...event, outcome: error instanceof LumenError ? safeReference(error.code) ?? 'error' : 'error' });
          throw error;
        }
        // The window of the system was closed without a choice, so nothing was saved.
        if (TOLD.has(route.path) || route.path === '/api/samples/save' && result && typeof result === 'object' && 'cancelled' in result) return result;
        // Outside the catch above: a line that cannot be written must not turn a change that was made into a failed one.
        const after = record ? latest(entity) : undefined;
        const made = result && typeof result === 'object' && 'relationship' in result ? result.relationship : result;
        const recordId = made && typeof made === 'object' && 'id' in made ? safeReference(made.id) : null;
        append({ ...event, outcome: 'accepted', afterRef: after ? `version:${after}` : recordId });
        return result;
      },
    };
  });
}
