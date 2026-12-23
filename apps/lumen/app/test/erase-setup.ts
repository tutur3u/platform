import { openApp } from '../src/app';
import type { ErasePlan, EraseResult } from '../src/data/erase-types';
import { LumenError } from '../src/errors';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

export const open: (() => void)[] = [];
/** After each test: ends every Lumen it started and removes its folder. */
export const closeAll = () => { for (const close of open.splice(0)) close(); };

export function start(home = temporaryHome()) {
  const app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  let closed = false;
  const close = () => { if (!closed) { closed = true; app.close(); } };
  open.push(() => { close(); home.cleanup(); });
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await dispatch(app.routes, new Request(`http://localhost${path}`, {
      method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    }));
    return (response instanceof Response ? await response.json() : response) as T;
  };
  const refused = async (method: string, path: string, body?: unknown) => {
    try { await call(method, path, body); } catch (error) { if (error instanceof LumenError) return error.code; throw error; }
    return 'accepted';
  };
  const plan = (id: string) => call<ErasePlan>('GET', `/api/records/${id}/erase`);
  const erase = async (id: string, more: object = {}) => call<EraseResult>('POST', `/api/records/${id}/erase`, { token: (await plan(id)).token, confirm: true, ...more });
  const run = (sql: string, ...values: (string | number | null)[]) => app.db.query(sql).run(...values);
  /** Tables with a row that holds the text. */
  const tables = (text: string) => (app.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
    .filter(({ name }) => (app.db.query(`SELECT * FROM "${name}"`).all() as object[]).some((row) => JSON.stringify(row).includes(text))).map((row) => row.name);
  return { home, app, call, refused, plan, erase, run, tables, close };
}
export type Lumen = ReturnType<typeof start>;

export const note = async (lumen: Lumen, title: string, body = '') =>
  (await lumen.call<{ id: string }>('POST', '/api/collections/default-notes/records', { data: { title, body } })).id;
