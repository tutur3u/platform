import type { AuditInput, AuditStore } from '../audit/store';
import { LumenError } from '../errors';
import { budgetCurrency, validBudget } from '../insights/budget';
import type { InsightsService } from '../insights/service';
import type { RetentionService } from '../insights/retention';
import { RETENTION_CATEGORIES, RETENTION_CHOICES } from '../insights/retention-types';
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
      handle: ({ query }) => ({
        events: audit.list({ q: query.get('q') ?? '', actor: query.get('actor') ?? undefined, after: Number(query.get('start')) || undefined, before: Number(query.get('end')) || undefined }),
        checkpoint: audit.checkpoint(),
      }),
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

const safeReference = (value: unknown) => typeof value === 'number' ? String(value)
  : typeof value === 'string' && /^[a-zA-Z0-9:._/-]{1,180}$/.test(value) && redactStoredText(value) === value ? value : null;

export function withAudit(routes: Route[], audit: AuditStore, latest: (recordId: string) => number | undefined): Route[] {
  return routes.map((route) => {
    const auditedRead = route.path.endsWith('/export') || route.path.endsWith('/research-export');
    if ((route.method === 'GET' && !auditedRead) || route.path === '/api/retention/preview') return route;
    return {
      ...route,
      async handle(request) {
        const entity = safeReference(request.params.id ?? request.params.name);
        const record = entity && route.path.startsWith('/api/records/:id');
        const before = record ? latest(entity) : undefined;
        const actor: AuditInput['actor'] = route.path.endsWith('/import') || request.body.source === 'import' ? 'import'
          : request.body.source === 'generate' || /\/(generate|ask|process|send|embed)(\/|$)/.test(route.path) ? 'model' : 'user';
        const event = { actor, action: `${route.method} ${route.path}`, entity, beforeRef: before ? `version:${before}` : null };
        try {
          const result = await route.handle(request);
          const after = record ? latest(entity) : undefined;
          const recordId = result && typeof result === 'object' && 'id' in result ? safeReference(result.id) : null;
          audit.append({ ...event, outcome: 'accepted', afterRef: after ? `version:${after}` : recordId });
          return result;
        } catch (error) {
          audit.append({ ...event, outcome: error instanceof LumenError ? safeReference(error.code) ?? 'error' : 'error' });
          throw error;
        }
      },
    };
  });
}
