import type { ValReply } from '../../shared/val/actions.ts';

const looksLikeKey = /\b(?:sk-[A-Za-z0-9_-]{8,}|Bearer [A-Za-z0-9._~-]{24,})/i;
export const modelId = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalid(): never {
  throw new Error('Invalid reply');
}

function decode(raw: string, key: string, models = false) {
  const value: unknown = JSON.parse(raw);
  if (!object(value) || 'error' in value) return invalid();
  const decoded = JSON.stringify(value);
  if (decoded.includes(key) || (models && looksLikeKey.test(decoded)))
    return invalid();
  return value;
}

function catalogue(raw: string, key: string): ValReply {
  const { data } = decode(raw, key, true);
  if (!Array.isArray(data)) return invalid();
  const base = new Set<string>();
  const ambiguous = new Set<string>();
  for (const item of data) {
    if (!object(item) || typeof item.id !== 'string' || !modelId.test(item.id))
      continue;
    const direct = object(item.info) && item.info.base_model_id === null;
    (direct ? base : ambiguous).add(item.id);
  }
  const ids = [...base]
    .filter((id) => !ambiguous.has(id))
    .sort()
    .slice(0, 256);
  if (!ids.length || ids.join('').includes(key)) return invalid();
  return { kind: 'models', ids };
}

// A suffix matching the beginning of the credential stays private until disambiguated.
function visibleEnd(text: string, key: string) {
  for (let n = Math.min(text.length, key.length - 1); n > 0; n--) {
    if (text.endsWith(key.slice(0, n))) return text.length - n;
  }
  return text.length;
}

export function valReader(
  models: boolean,
  key: string,
  progress: (text: string) => void
) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let remaining = models ? 5_000_000 : 512_000;
  const fragments: string[] = [];
  let fields: string[] = [];
  let text = '';
  let stopped = false;
  let shown = 0;
  let updates = 0;

  function event(raw: string): ValReply | undefined {
    if (raw === '[DONE]') {
      if (!stopped || !text.trim()) return invalid();
      return { kind: 'text', text };
    }
    const { choices } = decode(raw, key);
    if (!Array.isArray(choices)) return invalid();
    if (stopped && choices.length === 0) return;
    const choice: unknown = choices[0];
    if (
      stopped ||
      choices.length !== 1 ||
      !object(choice) ||
      (choice.index !== undefined && choice.index !== 0)
    )
      return invalid();
    const { finish_reason: reason, delta } = choice;
    if (reason === 'content_filter')
      return { kind: 'refused', code: 'filtered' };
    if ((reason != null && reason !== 'stop') || !object(delta))
      return invalid();
    const {
      content,
      role,
      tool_calls: calls,
      function_call: call,
      refusal,
    } = delta;
    if (
      (role != null && role !== 'assistant') ||
      refusal ||
      call != null ||
      (calls != null && (!Array.isArray(calls) || calls.length))
    )
      return invalid();
    stopped = reason === 'stop';
    if (content == null || content === '') return;
    if (typeof content !== 'string' || !content.isWellFormed())
      return invalid();
    const boundary = Math.max(0, text.length - key.length + 1);
    text += content;
    if (text.includes(key, boundary)) return invalid();
    // Bound cumulative page traffic even if every event carries one character.
    if (updates < 256 && (updates < 16 || text.length - shown >= 128)) {
      const end = visibleEnd(text, key);
      if (end > shown) {
        shown = end;
        updates++;
        progress(text.slice(0, end));
      }
    }
  }

  return {
    push(chunk: Uint8Array): ValReply | undefined {
      remaining -= chunk.byteLength;
      if (remaining < 0) return invalid();
      const decoded = decoder.decode(chunk, { stream: true });
      if (models || !decoded.includes('\n')) {
        if (decoded) fragments.push(decoded);
        return;
      }
      const lines = decoded.split('\n');
      const tail = lines.pop();
      for (const part of lines) {
        const line = fragments.length ? fragments.join('') + part : part;
        fragments.length = 0;
        const field = line.endsWith('\r') ? line.slice(0, -1) : line;
        if (field === '' && fields.length) {
          const reply = event(fields.join('\n'));
          fields = [];
          if (reply) return reply;
        } else if (field === 'data' || field.startsWith('data:')) {
          fields.push(field.slice(5).replace(/^ /, ''));
        }
      }
      if (tail) fragments.push(tail);
    },
    end(): ValReply {
      if (!models) return invalid();
      return catalogue(fragments.join('') + decoder.decode(), key);
    },
  };
}
