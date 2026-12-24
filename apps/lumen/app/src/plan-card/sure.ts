import { normalized } from '../domain/unicode';
import { fold } from '../domain/words';
import { escape, isRework, lower, says, tidy, withoutQuotes } from '../chat-changes/words';

/**
 * Whether a step may be chosen beforehand. These lists only ever allow a tick. In a language they do not know, or beside
 * words they cannot place, a step is shown and the person chooses it.
 */
const words = (list: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, 'giu');

/** What a step does that has no words of its own in the message. */
export type Act = 'clear' | 'copy' | 'connect' | 'works' | 'disconnect' | 'choose';
const CONNECT = 'connect|link|relate|associate|attach|tie|join|kết nối|liên kết|nối|gắn';
const ACTS: Record<Act, RegExp> = {
  clear: words('clear|remove|delete|empty|erase|blank|drop|no longer|xóa|xoá|bỏ|gỡ|làm trống|để trống'),
  copy: words('copy|copies|duplicate|same|shares?|shared|sharing|also has|as well|too|use|take|bring|put|give|gives|set|cùng|chung|giống|chép|lấy|dùng|gán'),
  connect: words(CONNECT),
  works: words(`${CONNECT}|works?|working|job|employed|hired|joined|làm`),
  disconnect: words('disconnect|unlink|separate|no longer|any ?more|ngắt|tách'),
  choose: words('done|finish|finished|complete|completed|close|closed|tick|check off|mark|marked|resolve|resolved|start|started|reopen|open|cancel|cancelled|archive|turn|xong|hoàn thành|hoàn tất|đóng|đánh dấu|mở lại|bật|tắt'),
};
/** "End the link between them", "bỏ liên kết": this ends a connection. It makes none and empties no field. */
const ENDS = words("(?:end|remove|delete|break|cut|drop|gỡ|bỏ|xóa|xoá|hủy|huỷ|ngắt)(?:\\s+[\\p{L}\\p{N}'’.]+){0,4}?\\s+(?:links?|connections?|liên kết|kết nối)");
const REFUSES = words(["not|never|cannot|\\p{L}+n['’]t|without|if|unless|whether|suppose|supposing|assuming|imagine|pretend|wish|rather than|instead of|nope|nah",
  'không|chưa|chẳng|chả|đừng|nếu|giả sử|giả như|trừ khi|khoan|ước gì'].join('|'));
/** "No" and "thôi" mean it at the start. "Only the second one" ends with the same word in Vietnamese. */
const NO = /(?:^|[.!?;,–-]\s*)(?:no|thôi|khỏi)(?![\p{L}\p{N}])(?!\s+(?:longer|more))/iu;
/** "Can you close them?" ends with such a word in Vietnamese. */
const ASKING = /(?<!\p{L})(?:không|chưa)(?=\s*(?:nhỉ|ạ|vậy)?\s*(?:[?？]|$))/giu;
const refuses = (text: string) => { const said = text.replace(ASKING, ' '); return said.search(REFUSES) >= 0 || NO.test(said.trim()); };

/** The commonest words of English messages. Words that other languages spell the same are left out where they say little here. */
const ENGLISH = new Set(('the and to of for with from it its this that these those them they he she his my your our you we i am are be been has have had is of at by all both one two first second third last next '
  + 'only just also too now then today tomorrow yesterday please yes yeah yep ok okay sure go ahead do does did can could would should will let lets make get got give put add set change update use new old '
  + 'call remind remove delete clear close finish finished done mark tick save write connect link copy move start end fill correct name number phone email note task date day week month year same another other each every '
  + 'every else more no not dont doesnt isnt never when who what which where how here there everything nothing about into out up works work likes like needs need wants want thanks thank great good fine right').split(' '));

/** The same for Vietnamese: letters that no other language writes, and common words without one. */
const VIETNAMESE = /[ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/u;
const PLAIN = new Set('có vâng dạ ừ ok thêm giúp mình tôi em anh làm cái và là hai ba cho xong ghi chú xóa xoá tên thành sang công việc liên hệ cùng chung dùng luôn thì như nhé đi'.split(' '));

/** Whether a message is in English or Vietnamese, as far as it says anything besides names and values. `names`: folded words that only name something here. */
export function understood(message: string, names: ReadonlySet<string>) {
  // A word in capitals inside a sentence is a name.
  const text = withoutQuotes(normalized(message)).replace(/\S+@\S+/g, ' ').replace(/(?<=[\p{L}\p{N},]\s+)\p{Lu}[\p{L}'’-]*/gu, ' ').replace(/['’]/g, '');
  const left = (text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => /\p{L}/u.test(word) && !fold(word).every((part) => names.has(part)));
  return left.filter((word) => ENGLISH.has(word) || PLAIN.has(word) || VIETNAMESE.test(word)).length * 3 >= left.length;
}

/** Whether the person's message itself takes nothing back and works on no text. */
export function plain(message: string, typed: boolean) {
  const own = withoutQuotes(normalized(message));
  return typed && !refuses(own) && !isRework(own);
}

/** What a step touches, by the names it can go by in a message. */
export interface Touches {
  /** Titles of the records it changes or connects. */
  records?: readonly (string | undefined)[];
  /** Names of the field, and of the choice. */
  fields?: readonly string[];
  /** The title of the record a value is copied from. */
  from?: string;
  /** One end of the connection is a new entry of this card: "add this task and connect it with him". */
  made?: boolean;
}
/** `agreed`: the message is a yes to an offer, so "close" can mean another thing. `added`: titles of new entries, whose words say nothing about other steps. */
export interface Asking { typed: boolean; agreed?: boolean; added?: readonly string[] }

/** These mean a task or a tick and little else: "close them all". "Open", "start" and "turn" are in many other sentences. */
const FINISHES = words('done|finish|finished|complete|completed|close|closed|tick|check off|mark|marked|resolve|resolved|cancel|cancelled|xong|hoàn thành|hoàn tất|đóng|đánh dấu');
/** What is asked for is something new, so such a word can be a part of it. */
const ADDS = words('add|put|create|remind|new|thêm|tạo|nhắc|mới');
/** What such a word can be about without a name: what was just talked about. */
const THESE = words('it|that|this|them|these|those|all|both|everything|tasks?|nó|chúng|này|đó|hết|tất cả|cả hai|việc');
/** Words for the entry that was just asked for, and for who it is about. */
const THEM = words('it|him|her|them|this|that|nó|họ|(?:anh|chị|cô|chú|ông|bà|em|bạn) ấy|này|đó');
/** A part of a sentence that says one thing. The point of "Mai T." ends none. */
const PARTS = /[,;:!?\n]+|(?<!(?<!\p{L})\p{L})\.(?=\s|$)|\s(?:and|then|but|or|và|rồi|nhưng|còn)(?=\s)/giu;

/** What can stand before a name in a list, and what can follow the last one. */
const LISTED = '(?:(?:the|my|her|his|their|its|your)\\s+)?';
const ENDED = '(?:\\s+(?:too|please|now|đi|nhé))*(?:\\s+(?:are|đều|as)\\s+(?:(?:all|both|now|already|đã)\\s+)?(?:done|finished|closed|completed?|xong))?(?=\\s*(?:$|[,;:.!?])|\\s+(?:and|or|và)(?![\\p{L}\\p{N}]))';
/** "The report and the slides", "her phone and email": one list, so what is said of it is said of each. "And the email to Linh can wait" says something else, as more than names comes after it. */
function listed(text: string, titles: readonly (string | undefined)[], fields: readonly string[]) {
  // Each word once: the same word twice gives a pattern with endless ways to read a text that does not fit.
  const own = [...new Set(titles.flatMap((title) => title?.match(/[\p{L}\p{N}]+/gu) ?? []).map(lower))].map(escape).join('|');
  const name = `${LISTED}(?:${[...(own ? [`(?:${own})(?:\\s+(?:${own})){0,12}`] : []), ...fields.map(escape)].join('|')})(?![\\p{L}\\p{N}])`;
  if (!own && !fields.length) return text;
  return text.replace(new RegExp(`(?:\\s*,)?\\s+(?:(?:and|or|và)\\s+)?(${name}(?=(?:\\s+(?:of|của|with|với|to|from)\\s+${name}){0,3}${ENDED}))`, 'giu'), ' $1');
}

/** Whether a title is named, whole or by a word of it that says something. A name of a person counts as it is written: "mai" is tomorrow. */
function named(part: string, title: string | undefined) {
  if (!title) return false;
  if (title.trim().includes(' ') && says(part, title)) return true;
  const own = title.match(/[\p{L}\p{N}]+/gu) ?? [];
  const person = own.every((word) => /^\p{Lu}/u.test(word));
  const telling = own.filter((word) => /\p{L}{2}/u.test(word) && (person || !(ENGLISH.has(lower(word)) || PLAIN.has(lower(word)))));
  const there = part.match(/[\p{L}\p{N}]+/gu) ?? [];
  return telling.some((word) => there.some((each) => (!person || /^\p{Lu}/u.test(each)) && (lower(each) === lower(word) || (fold(each).join() === lower(each) && fold(word).join() === lower(each)))));
}

/** What stands around the names in a connection, besides the common words. */
const BESIDE = words('với|vào|tới|đến|cho|của|giữa');
/** Whether a part names somebody or something else than the step touches: "link it with Mai" says nothing for a connection with Linh. `any`: every word that is not a common one counts, not only one written as a name. */
function another(part: string, act: Act, own: readonly (string | undefined)[], any: boolean) {
  const mine = new Set(own.flatMap((name) => fold(name ?? '')));
  // "End Bao's link with Mai": the names in between stay.
  const names = (text: string) => ` ${(text.match(/(?<=[^\p{L}])\p{Lu}[\p{L}\p{N}]*/gu) ?? []).join(' ')} `;
  const rest = (any ? part.replace(ENDS, names).replace(BESIDE, ' ') : part).replace(ACTS[act], ' ').replace(THEM, ' ');
  const first = part.search(/[\p{L}\p{N}]/u);
  return [...rest.matchAll(/[\p{L}\p{N}]{2,}/gu)].some(([word]) => !fold(word).every((each) => mine.has(each))
    && ((/^\p{Lu}/u.test(word) && !part.startsWith(word, first)) || (any && !ENGLISH.has(lower(word)) && !PLAIN.has(lower(word)))));
}

/**
 * Whether the person's own words ask for a step that has no words of its own. The word for what it does is not enough:
 * "yes, add that too" copies nothing. So the same part of the sentence has to name what the step touches as well.
 * Words in a quote are somebody else's, unless the quote is just the title of that record.
 */
export function orders(act: Act, message: string, { typed, agreed = false, added = [] }: Asking, { records = [], fields = [], from, made = false }: Touches) {
  if (!plain(message, typed)) return false;
  let text = tidy(message.replaceAll('\n', ' ; '));
  for (const title of added) if (title.trim()) text = text.replace(new RegExp(escape(tidy(title)), 'giu'), ' … ');
  for (const title of [...records, from]) if (title?.trim()) text = text.replace(new RegExp(`["“„«]${escape(tidy(title))}["”“»]`, 'giu'), tidy(title));
  const own = withoutQuotes(text);
  const said = (part: string) => (part.replace(ENDS, ' ').match(ACTS[act])?.length ?? 0) + (act === 'disconnect' ? part.match(ENDS)?.length ?? 0 : 0);
  if (said(own) !== said(text)) return false;
  return listed(own, [...records, from], fields).split(PARTS).some((part) => {
    const field = fields.some((name) => says(part, name));
    if (!said(part) && !(act === 'choose' && field)) return false;
    const record = records.some((title) => named(part, title));
    if (act === 'connect' || act === 'works' || act === 'disconnect') return (record || (made && !agreed && part.search(THEM) >= 0)) && (records.every((title) => named(part, title)) || !another(part, act, records, true));
    if (act === 'clear') return field && (record || !another(part, act, [...records, ...fields], false));
    if (act === 'choose' && !agreed && part.search(FINISHES) >= 0 && part.search(THESE) >= 0 && own.search(ADDS) < 0) return true;
    return act === 'copy' ? named(part, from) && ((record && !records.includes(from)) || (field && !another(part, act, [...records, from, ...fields], false))) : record;
  });
}
