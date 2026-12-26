/**
 * Removes secrets from any text before it is printed or returned. It knows every
 * secret value loaded in this process, including the shortened forms providers
 * echo back, and the general shapes of keys and authorisation headers.
 */
const known = new Map<string, { uri: string; masked: RegExp; needles: string[] }>();

export function registerSecret(value: string) {
  if (value.length < 6 || known.has(value)) return;
  // "abc...wxyz" or "abc*****wxyz"
  const masked = `${escape(value.slice(0, 3))}[\\w-]{0,12}(?:\\*{2,}|\\.{3,}|…)[\\w*.-]{0,40}?${escape(value.slice(-4))}`;
  known.set(value, { uri: encodeURIComponent(value), masked: new RegExp(masked, 'g'), needles: secretNeedles(value) });
}

/** Every key that leaves the store is redacted from text from then on. */
export function knownSecret(value: string | null | undefined) {
  if (value) registerSecret(value);
  return value || null;
}

const PATTERNS: [RegExp, string][] = [
  [/\b(authorization|x-api-key|x-goog-api-key|api-key)(["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',;}]+/gi, '$1$2[redacted]'],
  [/\bBearer\s+[A-Za-z0-9._~+/=*-]{8,}/g, 'Bearer [redacted]'],
  [/([?&](?:key|api_key|apikey|token|access_token)=)[^&\s"']+/gi, '$1[redacted]'],
  [/\bfc-[A-Za-z0-9]{16,}/g, '[redacted]'],
  [/\b(?:sk-|AIza|ttr_)[A-Za-z0-9_*.…-]{6,}/g, '[redacted]'],
];

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function redact(text: string) {
  let output = text;
  for (const [secret, { uri, masked }] of known) {
    output = output.split(secret).join('[redacted]');
    if (uri !== secret) output = output.split(uri).join('[redacted]');
    output = output.replace(masked, '[redacted]');
  }
  for (const [pattern, replacement] of PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

/** The shortest piece of a key's base64 text that is searched for. */
const MIN_BASE64_NEEDLE = 8;
/** Decoding passes over provider output: enough for an escape inside an escape, in either order. */
const DECODE_PASSES = 3;

const JSON_ESCAPES: Record<string, string> = {
  '"': '"',
  '\\': '\\',
  '/': '/',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
};

/** Undoes JSON string escapes: `\uXXXX` and the short ones such as `\/`. */
const unescapeJson = (text: string) =>
  text.replace(/\\(?:u([0-9a-fA-F]{4})|(["\\/bfnrt]))/g, (_, hex?: string, simple?: string) =>
    hex ? String.fromCharCode(Number.parseInt(hex, 16)) : (JSON_ESCAPES[simple as string] as string)
  );

const decodeUrl = (text: string) =>
  text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (encoded) => {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  });

/**
 * The part of the secret's base64 text that does not depend on the bytes around
 * it, for each of the three byte alignments it can have inside longer data, in
 * the standard and URL-safe alphabets. Padding is never part of it.
 */
function base64Forms(secret: string) {
  const bytes = Buffer.from(secret);
  const forms: string[] = [];
  for (const offset of [0, 1, 2]) {
    const encoded = Buffer.concat([Buffer.alloc(offset), bytes]).toString('base64').replace(/=+$/, '');
    // Leading characters that mix in earlier bytes, and a last one that mixes in later bytes.
    const start = [0, 2, 3][offset] as number;
    const end = encoded.length - ((offset + bytes.length) % 3 === 0 ? 0 : 1);
    const form = encoded.slice(start, end);
    // A piece this short, possibly empty, would match unrelated text.
    if (form.length < MIN_BASE64_NEEDLE) continue;
    forms.push(form, form.replaceAll('+', '-').replaceAll('/', '_'));
  }
  return forms;
}

function secretNeedles(secret: string) {
  return [secret, JSON.stringify(secret).slice(1, -1), ...base64Forms(secret)];
}

function decodedForms(text: string) {
  const forms = new Set([text]);
  let latest = [text];
  for (let pass = 0; pass < DECODE_PASSES && latest.length; pass += 1) {
    const decoded = latest.flatMap((form) => [decodeUrl(form), unescapeJson(form)]).filter((form) => !forms.has(form));
    for (const form of decoded) forms.add(form);
    latest = [...new Set(decoded)];
  }
  return [...forms];
}

/**
 * True when `text` holds `secret` as is, JSON-escaped (`\uXXXX`, `\/` and the
 * other escapes, or in quoted form), URL-encoded, both of these in either order,
 * or in base64. An empty secret matches nothing. A
 * tripwire for a provider that repeats a key by accident: other transformations
 * are not recognised. Used to refuse provider output that repeats a key.
 */
export function containsSecret(text: string, secret: string) {
  if (!secret) return false;
  const needles = known.get(secret)?.needles ?? secretNeedles(secret);
  return decodedForms(text).some((form) => needles.some((needle) => form.includes(needle)));
}

/** Whether a transformed copy of any known secret is in `text`. */
function holdsCopy(text: string) {
  if (!known.size) return false;
  const forms = decodedForms(text);
  return [...known.values()].some(({ needles }) => forms.some((form) => needles.some((needle) => form.includes(needle))));
}

/** Also refuses transformed copies of known secrets in persistent diagnostic text and exports. */
export function redactStoredText(text: string) {
  const safe = redact(text);
  return holdsCopy(safe) ? '[redacted]' : safe;
}

/** Different transformed copies taken out of one text. With more than these, nothing of the text is returned. */
const MOST_COPIES = 20;

/**
 * Like `redactStoredText`, but only the place of a transformed copy is taken out, not the whole text. For a long text that
 * is divided afterwards: a secret on a border would be two halves, which nothing recognises any more.
 */
export function redactPlaces(text: string) {
  let safe = redact(text);
  for (let copies = 0; holdsCopy(safe); copies++) {
    if (copies === MOST_COPIES) return '[redacted]';
    const end = shortest(safe.length, (length) => holdsCopy(safe.slice(0, length)));
    const copy = safe.slice(end - shortest(end, (length) => holdsCopy(safe.slice(end - length, end))), end);
    safe = safe.split(copy).join('[redacted]');
  }
  return safe;
}

/** The keys of one provider can begin with the same signs. Fewer than this of a key are not looked for. */
const PIECE = 16;

/**
 * Like `redactPlaces`, also for a text in which something was cut before: what is left of a known key at the cut goes too,
 * from its beginning or from its end.
 */
export function redactPieces(text: string) {
  let safe = redactPlaces(text);
  for (const secret of known.keys()) {
    if (secret.length <= PIECE) continue;
    for (const first of [true, false]) {
      const piece = first ? secret.slice(0, PIECE) : secret.slice(-PIECE);
      for (let at = safe.indexOf(piece); at >= 0; at = safe.indexOf(piece, at)) {
        let [from, to] = [at, at + PIECE];
        if (first) while (to < safe.length && safe[to] === secret[to - from]) to += 1;
        else while (from > 0 && safe[from - 1] === secret[secret.length - (to - from) - 1]) from -= 1;
        safe = `${safe.slice(0, from)}[redacted]${safe.slice(to)}`;
        at = from + '[redacted]'.length;
      }
    }
  }
  return safe;
}

/** A length that is enough while one less is not. Nothing is never enough, and `all` always is. */
function shortest(all: number, enough: (length: number) => boolean) {
  let [less, length] = [0, all];
  while (length - less > 1) {
    const middle = (less + length) >> 1;
    if (enough(middle)) length = middle; else less = middle;
  }
  return length;
}
