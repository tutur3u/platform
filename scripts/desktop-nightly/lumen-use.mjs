// Uses Lumen through its engine, as its page does. Every entry is made up. A
// session is what the running engine wrote into Lumen's folder:
// { origin, secret }. No answer in here holds the secret or a key.
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const RECORD = 'Rice in stock: 12 kilos';
const ANSWER = 'We have 12 kilos of rice.';
const MODEL = { provider: 'ollama', model: 'made-up:1b' };

export async function call(
  { origin, secret },
  method,
  path,
  body,
  limit = 30_000,
  project = undefined
) {
  const response = await fetch(`${origin}/api/${path}`, {
    method,
    headers: {
      'x-lumen-token': secret,
      'content-type': 'application/json',
      ...(project && { 'x-lumen-project': project }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(limit),
  });
  const said = await response.text();
  let value = null;
  try {
    value = JSON.parse(said);
  } catch {
    // Some answers are empty.
  }
  return { status: response.status, value };
}
/** Short enough for a public log, and never something a person wrote. */
export const codeOf = ({ status, value }) =>
  typeof value?.error === 'string' ? `${status} ${value.error}` : `${status}`;

/** The first says which list, for the look after a restart. */
export async function addRecord(session, project = undefined) {
  const send = (path, body) =>
    call(session, 'POST', path, body, undefined, project);
  const made = await send('collections', {
    name: 'Stock',
    fields: [{ key: 'title', label: 'Title', type: 'text' }],
  });
  const list = made.value?.id;
  if (!list) return { list: null, code: codeOf(made) };
  const added = await send(`collections/${list}/records`, {
    data: { title: RECORD },
  });
  return { list: added.value?.id ? list : null, code: codeOf(added) };
}
export async function hasRecord(session, list, project = undefined) {
  const path = `collections/${list}/records`;
  const { value } = await call(
    session,
    'GET',
    path,
    undefined,
    undefined,
    project
  );
  return (
    value?.records?.length === 1 && value.records[0].data?.title === RECORD
  );
}

/** Another project, which has a folder and a database of its own. */
export async function addProject(session) {
  const made = await call(session, 'POST', 'workspaces', {
    name: 'Shop',
    project: 'Storeroom',
  });
  return { project: made.value?.id ?? null, code: codeOf(made) };
}
export async function versionOf(session) {
  const { value } = await call(session, 'GET', 'meta');
  return value?.version;
}

/**
 * Stands in for Ollama on this Mac. It always says the same, and the last words
 * only once `held` is over.
 */
async function aModel(held = null) {
  const heard = [];
  const answers = {
    '/api/tags': {
      models: [{ name: MODEL.model, size: 1_000, digest: 'a'.repeat(64) }],
    },
    '/api/version': { version: '0.14.0' },
    '/api/ps': { models: [] },
    // How a model is loaded: a request without a question.
    '/api/generate': { model: MODEL.model, response: '', done: true },
    '/api/show': {
      capabilities: ['completion'],
      model_info: {
        'general.architecture': 'llama',
        'llama.context_length': 32_768,
      },
    },
  };
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    if (answers[request.url])
      return response.end(JSON.stringify(answers[request.url]));
    if (request.url !== '/api/chat') return response.writeHead(404).end('{}');
    heard.push(body);
    const message = { role: 'assistant', content: ANSWER };
    const last = { done: true, done_reason: 'stop', eval_count: 8 };
    if (JSON.parse(body).stream !== true)
      return response.end(JSON.stringify({ message, ...last }));
    response.write(`${JSON.stringify({ message, done: false })}\n`);
    await held;
    response.end(`${JSON.stringify({ message: { content: '' }, ...last })}\n`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { heard, server, at: `http://127.0.0.1:${server.address().port}` };
}

/**
 * Starts a chat with this model and sends it the question. Lumen's answer to
 * that stays open until the model is done, but Lumen goes on without us too.
 */
async function ask(session, model, isWaiting = true) {
  await call(session, 'PUT', 'local-providers/ollama', {
    baseURL: `${model.at}/v1`,
  });
  const { value: made } = await call(session, 'POST', 'chat', MODEL);
  const { value: chat } = await call(session, 'GET', `chat/${made?.id}`);
  const { thread, studio } = chat ?? {};
  const question = {
    question: 'How much rice is in stock?',
    ...MODEL,
    observed: {
      scope: thread?.scope,
      ...(thread?.linked !== undefined && { linked: thread.linked }),
      studio,
      latest: null,
    },
  };
  const path = `chat/${made?.id}/send`;
  if (isWaiting)
    return { made, sent: await call(session, 'POST', path, question) };
  const response = await fetch(`${session.origin}/api/${path}`, {
    method: 'POST',
    headers: {
      'x-lumen-token': session.secret,
      'content-type': 'application/json',
    },
    body: JSON.stringify(question),
    signal: AbortSignal.timeout(30_000),
  });
  await response.body?.cancel();
  return { made, sent: { status: response.status, value: null } };
}

/** An answer that goes on until `end`, so that Lumen is busy meanwhile. */
export async function longAnswer(session) {
  let release = () => {};
  const model = await aModel(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  const { sent } = await ask(session, model, false);
  for (let tries = 0; model.heard.length === 0 && tries < 100; tries += 1)
    await sleep(200);
  return {
    passed: sent.status < 300 && model.heard.length > 0,
    code: codeOf(sent),
    async end() {
      release();
      await sleep(3000);
      model.server.closeAllConnections();
      model.server.close();
    },
  };
}

/** Asks about the record. The model has to hear of it, and we of its answer. */
export async function answersFromIt(session) {
  const model = await aModel();
  try {
    const { made, sent } = await ask(session, model);
    const code = codeOf(sent);
    for (let tries = 0; sent.status < 300 && tries < 100; tries += 1) {
      const { value } = await call(session, 'GET', `chat/${made.id}`);
      if (JSON.stringify(value?.turns?.at(-1) ?? '').includes(ANSWER))
        return { passed: model.heard.some((it) => it.includes(RECORD)), code };
      await sleep(200);
    }
    return { passed: false, code };
  } finally {
    model.server.closeAllConnections();
    model.server.close();
  }
}

/**
 * The same, but `send` asks on the page of the app, as the person does. The app
 * makes the chat then, and chooses this model because it is the only one.
 */
export async function answersOnPage(session, send) {
  const model = await aModel();
  try {
    await call(session, 'PUT', 'local-providers/ollama', {
      baseURL: `${model.at}/v1`,
    });
    await send();
    for (let tries = 0; tries < 150; tries += 1) {
      const { value: chats } = await call(session, 'GET', 'chat');
      if (chats?.length === 1) {
        const { value } = await call(session, 'GET', `chat/${chats[0].id}`);
        if (JSON.stringify(value?.turns?.at(-1) ?? '').includes(ANSWER))
          return model.heard.some((it) => it.includes(RECORD));
      }
      await sleep(200);
    }
    return false;
  } finally {
    model.server.closeAllConnections();
    model.server.close();
  }
}

/** Whoever has no secret, or comes from a page or a name elsewhere. */
export async function refusesOthers({ origin, secret }) {
  const statuses = [];
  for (const headers of [
    {},
    { 'x-lumen-token': 'b'.repeat(43) },
    { 'x-lumen-token': secret, origin: 'https://tuturuuu.com' },
  ])
    statuses.push((await fetch(`${origin}/api/meta`, { headers })).status);
  return statuses.join() === '401,401,403';
}

export const saveKey = async (session, value, provider = 'openai') =>
  codeOf(
    await call(session, 'POST', `keys/${provider}/slots`, {
      label: 'Made up',
      value,
    })
  );
/** The engine reads the saved key from where it is kept, and says only that. */
export const readKey = async (session, provider = 'openai') =>
  codeOf(await call(session, 'POST', `keys/${provider}/allow`, {}));
export async function keyPlace(session) {
  const { value } = await call(session, 'GET', 'keys');
  const { active, slots } =
    value?.providers?.find(({ name }) => name === 'openai') ?? {};
  const isSet = slots?.some(({ id, set }) => id === active && set === true);
  return isSet ? value.store : null;
}
