import { basename } from 'node:path';
import type { Store } from '../db/store';
import { backUpDatabase, backupsPath, listBackups, pruneUpgradeBackups } from '../db/upgrade-backup';
import { exportData, importData, MAX_IMPORT_BODY_BYTES, previewImport } from '../domain/data-transfer';
import { csvCell } from '../domain/export';
import { LumenError } from '../errors';
import { checkModelChoice } from '../local-ai/model-choice';
import { LOG_LEVELS, LOG_SOURCES, MAX_LOG_LIMIT, type Logger } from '../logs/logger';
import type { Fetch } from '../net/pinned-fetch';
import { KEPT_JOBS } from '../models/types';
import { setSettings, settingValues, timesNone } from '../settings';
import type { Route } from './router';

export function managementRoutes(home: string, store: Store, logger: Logger, localFetch?: Fetch, web?: { works: () => void }): Route[] {
  const settings = () => ({
    values: settingValues(store),
    dataDir: home,
    logsPath: logger.path,
    backupsDir: backupsPath(home),
  });
  return [
    {
      method: 'GET',
      path: '/api/logs',
      handle: ({ query }) => {
        const level = LOG_LEVELS.find((item) => item === query.get('level'));
        const source = LOG_SOURCES.find((item) => item === query.get('source'));
        if ((query.get('level') && !level) || (query.get('source') && !source)) {
          throw new LumenError('invalid_request');
        }
        return logger.list({
          level,
          source,
          q: query.get('q') ?? undefined,
          after: integerParameter(query, 'after', 0, Number.MAX_SAFE_INTEGER),
          limit: integerParameter(query, 'limit', 1, MAX_LOG_LIMIT),
        });
      },
    },
    {
      method: 'DELETE',
      path: '/api/logs',
      handle: () => {
        logger.clear();
        return { ok: true };
      },
    },
    {
      method: 'GET',
      path: '/api/logs/export',
      handle: ({ query }) => exportLogs(logger, query.get('format')),
    },
    { method: 'GET', path: '/api/settings', handle: settings },
    {
      method: 'PUT',
      path: '/api/settings',
      handle: async ({ body }) => {
        // Refused as a whole, so a switch never stands there that does nothing.
        if ((body.values as Record<string, unknown> | null)?.['web.enabled'] === true) web?.works();
        const none = timesNone(store);
        await checkModelChoice(store, body.values, localFetch);
        // Asking the server about the model takes a while. None chosen meanwhile is the newer choice.
        if (timesNone(store) !== none && ['ask', ...KEPT_JOBS].some((job) => (body.values as Record<string, unknown> | null)?.[`default.${job}.model`])) throw new LumenError('suggest_no_model', 409);
        setSettings(store, body.values);
        if (Object.hasOwn(body.values as object, 'logs.retentionDays')) logger.prune();
        return settings();
      },
    },
    { method: 'GET', path: '/api/backups', handle: () => ({ backups: listBackups(home) }) },
    {
      method: 'POST',
      path: '/api/backups',
      optionalBody: true,
      handle: () => {
        const backup = backUpDatabase(home);
        if (!backup) throw new LumenError('backup_unavailable', 503);
        pruneUpgradeBackups(home, backup);
        return { name: basename(backup) };
      },
    },
    { method: 'GET', path: '/api/data/export', handle: () => exportData(store) },
    { method: 'POST', path: '/api/data/import/preview', bodyLimit: MAX_IMPORT_BODY_BYTES, handle: ({ body }) => previewImport(store, body.content) },
    {
      method: 'POST',
      path: '/api/data/import',
      bodyLimit: MAX_IMPORT_BODY_BYTES,
      handle: ({ body }) => {
        if (body.same !== undefined && body.same !== 'skip' && body.same !== 'add') throw new LumenError('invalid_request');
        const result = importData(store, body.content, body.same);
        // The names of unknown parts are the file's own words, so the log only counts them.
        logger.log('info', 'import', 'data_import', 'Imported data', { ...result, unread: result.unread?.length });
        return result;
      },
    },
  ];
}

function integerParameter(query: URLSearchParams, name: string, min: number, max: number) {
  const raw = query.get(name);
  if (raw === null) return undefined;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new LumenError('invalid_request');
  }
  return value;
}

function exportLogs(logger: Logger, format: string | null) {
  if (format !== 'jsonl' && format !== 'csv') throw new LumenError('invalid_request');
  const lines = [];
  if (format === 'csv') lines.push('id,ts,level,source,event,message,data');
  for (const entry of logger.entries()) {
    lines.push(format === 'jsonl'
      ? JSON.stringify(entry)
      : [entry.id, entry.ts, entry.level, entry.source, entry.event, entry.message,
        entry.data === null ? null : JSON.stringify(entry.data)].map(csvCell).join(','));
  }
  return {
    fileName: `lumen-logs.${format}`,
    content: format === 'csv' ? `\uFEFF${lines.join('\r\n')}\r\n` : lines.length ? `${lines.join('\n')}\n` : '',
  };
}
