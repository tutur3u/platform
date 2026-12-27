export interface ChatLine { from: string; text: string; /** The day and the time as they stand in the file. */ day: string; time: string }
export interface ChatText { name: string; lines: ChatLine[] }

/** The names that chat programs give to the three parts of a message in their exports. */
const FROM = ['from', 'sender', 'sender_name', 'author', 'user'];
const TEXT = ['text', 'content', 'message', 'body'];
const TIME = ['time', 'date', 'timestamp', 'timestamp_ms', 'sent_at', 'created_at'];

type Entry = Record<string, unknown>;
const entry = (value: unknown): value is Entry => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A person can be a name or an entry with one. Telegram writes a text with links as a list of pieces. */
function wordsOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((piece) => typeof piece === 'string' ? piece : entry(piece) && typeof piece.text === 'string' ? piece.text : '').join('');
  return entry(value) && typeof value.name === 'string' ? value.name : undefined;
}

function moment(value: unknown): { day: string; time: string; at?: number } | undefined {
  if (typeof value === 'number' && value > 1e9) {
    const at = value > 1e11 ? value : value * 1_000;
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) return undefined;
    const iso = new Date(at - date.getTimezoneOffset() * 60_000).toISOString();
    return { day: iso.slice(0, 10), time: iso.slice(11, 16), at };
  }
  const [, day, time] = typeof value === 'string' ? /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(value) ?? [] : [];
  return day ? { day, time: time! } : undefined;
}

/** Undefined unless every message says who wrote it, what and when. Then it is a conversation and not some other list. */
export function chatOfJson(value: unknown): ChatText | undefined {
  const lists = Array.isArray(value) ? [value] : entry(value) ? Object.values(value).filter(Array.isArray) : [];
  const name = entry(value) ? [value.chat, value.name, value.title].find((item) => typeof item === 'string') as string | undefined : undefined;
  for (const list of lists) {
    // Telegram puts "joined the group" between the messages, as its own type.
    const messages = list.filter((item) => entry(item) && item.type !== 'service') as Entry[];
    const first = messages[0];
    if (!first || messages.length < 2) continue;
    const key = (names: string[], fits: (value: unknown) => unknown) => names.find((item) => item in first && fits(first[item]) !== undefined);
    const [from, text, time] = [key(FROM, wordsOf), key(TEXT, wordsOf), key(TIME, moment)];
    if (!from || !text || !time) continue;
    const lines: (ChatLine & { at?: number })[] = [];
    for (const message of messages) {
      const when = moment(message[time]);
      const who = wordsOf(message[from]);
      if (!when || who === undefined) break;
      lines.push({ from: who, text: wordsOf(message[text]) ?? '', ...when });
    }
    if (lines.length !== messages.length) continue;
    // Some programs write the newest message first.
    if (lines[0]!.at !== undefined && lines[0]!.at > (lines.at(-1)!.at ?? 0) || `${lines[0]!.day} ${lines[0]!.time}` > `${lines.at(-1)!.day} ${lines.at(-1)!.time}`) lines.reverse();
    return { name: name ?? '', lines: lines.map(({ from: who, text: words, day, time: clock }) => ({ from: who, text: words, day, time: clock })) };
  }
  return undefined;
}

const LINE = /^\u200e?\[?(\d{1,4}[./-]\d{1,2}[./-]\d{1,4}),? {1,2}(\d{1,2}:\d{2})(?::\d{2})?([ \u202f]?[ap]\.?m\.?)?\]?(?: -)? ([^:\n]{1,80}): (.*)$/i;
/** Lines without a name, such as "messages are encrypted", as WhatsApp writes them. */
const NEWS = /^\u200e?\[?\d{1,4}[./-]\d{1,2}[./-]\d{1,4},? {1,2}\d{1,2}:\d{2}(?::\d{2})?(?:[ \u202f]?[ap]\.?m\.?)?\]?(?: -)? /i;

/** The text that WhatsApp and others export: day, time, name and words in every line. */
export function chatOfLines(text: string): ChatText | undefined {
  const lines: ChatLine[] = [];
  let open = false;
  for (const line of text.replaceAll('\r', '').split('\n')) {
    const [, day, time, half = '', from, words] = LINE.exec(line) ?? [];
    if (day) { lines.push({ day, time: `${time}${half}`, from: from!, text: words! }); open = true; }
    else if (NEWS.test(line)) open = false;
    else if (open) lines.at(-1)!.text += `\n${line}`;
    // Something else stands above the first message, so this is a text that quotes one.
    else if (!lines.length && line.trim()) return undefined;
  }
  if (lines.length < 3 || new Set(lines.map((line) => line.from)).size < 2) return undefined;
  for (const line of lines) line.text = line.text.trim();
  return { name: '', lines };
}
