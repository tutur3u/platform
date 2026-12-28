import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import type test from 'node:test';

/** Seals nothing. It only shows that what is read was written by the same Mac. */
export function fakeCrypto(name: string) {
  return {
    isEncryptionAvailable: () => true,
    encryptStringAsync: async (clear: string) =>
      Buffer.from(`sealed:${name}:${Buffer.from(clear).toString('base64')}`),
    decryptStringAsync: async (sealed: Buffer) => {
      const prefix = `sealed:${name}:`;
      const text = sealed.toString('utf8');
      assert.ok(text.startsWith(prefix), 'unexpected ciphertext');
      return {
        result: Buffer.from(text.slice(prefix.length), 'base64').toString(
          'utf8'
        ),
      };
    },
  };
}

/** What Val answers to this key. The app drops a reply that holds the key itself. */
export const replyTo = (key: string) =>
  `reply:${createHash('sha256').update(key).digest('hex')}`;

/** Val, as far as the app may ask it. No request leaves this Mac. */
export function mockValHttps(
  t: test.TestContext,
  model: string,
  seenAuth: string[],
  hooks?: {
    onPostStart?: (finish: (text: string) => void, req: EventEmitter) => void;
  }
) {
  t.mock.method(https, 'request', (options: https.RequestOptions) => {
    assert.equal(options.hostname, 'val.rmit.edu.au');
    const auth = String(Reflect.get(options.headers!, 'Authorization'));
    seenAuth.push(auth);
    let destroyed = false;
    const req = Object.assign(new EventEmitter(), {
      destroy() {
        destroyed = true;
        req.emit('close');
      },
      end(body?: string) {
        const list = options.method === 'GET';
        const res = Object.assign(new EventEmitter(), {
          destroy() {
            destroyed = true;
          },
          statusCode: 200,
          headers: {
            'content-type': list ? 'application/json' : 'text/event-stream',
          },
        });
        req.emit('response', res);
        if (list) {
          assert.equal(body, undefined);
          res.emit(
            'data',
            Buffer.from(
              JSON.stringify({
                data: [{ id: model, info: { base_model_id: null } }],
              })
            )
          );
          res.emit('end');
          return;
        }
        assert.equal(JSON.parse(body!).model, model);
        const send = (text: string) => {
          if (destroyed) return;
          res.emit(
            'data',
            Buffer.from(
              'data: ' +
                JSON.stringify({
                  choices: [
                    { delta: { content: text }, finish_reason: 'stop' },
                  ],
                }) +
                '\n\ndata: [DONE]\n\n'
            )
          );
        };
        if (hooks?.onPostStart) {
          hooks.onPostStart(send, req);
          return;
        }
        send(replyTo(auth.slice('Bearer '.length)));
      },
    });
    return req;
  });
}
