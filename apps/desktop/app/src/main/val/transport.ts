import { chatBody, isPlainMessage } from '../../shared/val/conversation.ts';
import type { ClientRequest, IncomingMessage } from 'node:http';
import https from 'node:https';
import type { NoModels, ValReply } from '../../shared/val/actions.ts';
import { isOn, onChange } from '../offline/gate.ts';
import type { ValOperation } from './actions.ts';
import { modelId, valReader } from './stream.ts';

/** No connection was made, so Val got nothing. */
const NEVER_CONNECTED = new Set([
  ...['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'],
  ...['ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN'],
]);

function refusal(
  status: number | undefined,
  wait?: string
): ValReply | undefined {
  if (status === 401 || status === 403)
    return { kind: 'refused', code: 'access' };
  if (status !== 429) return;
  const seconds = wait && /^\d+$/.test(wait) ? Number(wait) : 0;
  return seconds > 0 && seconds <= 86400
    ? { kind: 'refused', code: 'limited', seconds }
    : { kind: 'refused', code: 'limited' };
}

export async function exchangeVal(
  key: Buffer,
  action: ValOperation,
  signal: AbortSignal,
  progress: (text: string) => void,
  consume: (request: {
    kind: string;
    method: string;
    path: string;
    body?: string;
  }) => boolean
): Promise<ValReply> {
  if (isOn() || signal.aborted || !key.length || key.length > 4096)
    return { kind: 'not sent' };
  const token = key.toString('utf8');
  if (!/^[A-Za-z0-9._~+/-]+=*$/.test(token)) return { kind: 'not sent' };
  const models = action.kind === 'models';
  let body: string | undefined;
  if (!models) {
    const { model, text } = action;
    if (
      typeof model !== 'string' ||
      !modelId.test(model) ||
      !isPlainMessage(text) ||
      model.includes(token) ||
      text.includes(token) ||
      action.history?.some(
        (t) => t.question.includes(token) || t.answer.includes(token)
      )
    )
      return { kind: 'not sent' };
    body = chatBody(action);
  }

  const method = models ? 'GET' : 'POST';
  const path = models ? '/api/models' : '/api/chat/completions';
  if (!consume({ kind: action.kind, method, path, body }) || signal.aborted)
    return { kind: 'not sent' };
  return new Promise<ValReply>((resolve) => {
    let request: ClientRequest | undefined;
    let response: IncomingMessage | undefined;
    let settled = false;
    let dispatched = false;
    const timer = setTimeout(end, models ? 30_000 : 120_000);
    function finish(reply: ValReply) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', end);
      stopHearing();
      resolve(reply);
      response?.destroy();
      request?.destroy();
    }
    function fail(why: NoModels = 'no_answer') {
      if (!dispatched) finish({ kind: 'not sent' });
      else finish(models ? { kind: 'failed', why } : { kind: 'uncertain' });
    }
    function end() {
      fail();
    }
    /** Only the code is looked at. The rest may name the request. */
    const noWay = ({ code = '' }: NodeJS.ErrnoException) =>
      fail(NEVER_CONNECTED.has(code) ? 'no_connection' : 'no_answer');
    const stopHearing = onChange(end);
    signal.addEventListener('abort', end, { once: true });
    try {
      request = https.request({
        protocol: 'https:',
        hostname: 'val.rmit.edu.au',
        port: 443,
        agent: false,
        rejectUnauthorized: true,
        method,
        path,
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: models ? 'application/json' : 'text/event-stream',
          ...(body === undefined
            ? {}
            : {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(body),
              }),
        },
      });
      request.on('error', noWay);
      request.once('close', end);
      request.once('response', (incoming) => {
        incoming.on('error', end);
        if (settled) return incoming.destroy();
        response = incoming;
        incoming.once('aborted', end);
        incoming.once('close', end);
        if (incoming.statusCode !== 200) {
          const reply = refusal(
            incoming.statusCode,
            incoming.headers['retry-after']
          );
          const isDown = (incoming.statusCode ?? 0) >= 500;
          return reply
            ? finish(reply)
            : fail(isDown ? 'service_down' : 'unclear');
        }
        const type = incoming.headers['content-type']
          ?.split(';')[0]
          ?.trim()
          .toLowerCase();
        if (type !== (models ? 'application/json' : 'text/event-stream'))
          return fail('unclear');
        const reader = valReader(models, token, (text) => {
          if (!settled) progress(text);
        });
        incoming.on('data', (chunk: Buffer) => {
          if (settled) return;
          try {
            const reply = reader.push(chunk);
            if (reply) finish(reply);
          } catch {
            fail('unclear');
          }
        });
        incoming.once('end', () => {
          if (settled) return;
          try {
            finish(reader.end());
          } catch {
            fail('unclear');
          }
        });
      });
      if (signal.aborted) {
        request.destroy();
        return fail();
      }
      dispatched = true;
      request.end(body);
    } catch {
      fail();
    }
  });
}
