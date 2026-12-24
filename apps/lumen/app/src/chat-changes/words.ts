import { normalized } from '../domain/unicode';
import { isQuestion, splitSentences } from '../learning/extract';

/**
 * Checks on the person's words. None of them finds a change: a model does that, in any wording. They only hold back
 * what it found, or say that a name of a field stands in the sentence.
 */
export const tidy = (text: string) => normalized(text).replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
export const lower = (text: string) => tidy(text).toLocaleLowerCase();
export const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Where a phrase stands as whole words, or -1. */
export function placeOf(text: string, phrase: string): number {
  const wanted = lower(phrase);
  if (!wanted) return -1;
  const start = /^[\p{L}\p{N}]/u.test(wanted) ? '(?<![\\p{L}\\p{N}])' : '';
  const end = /[\p{L}\p{N}]$/u.test(wanted) ? '(?![\\p{L}\\p{N}])' : '';
  return lower(text).search(new RegExp(`${start}${escape(wanted)}${end}`, 'u'));
}
export const says = (text: string, phrase: string) => placeOf(text, phrase) >= 0;
const any = (phrases: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${phrases})(?![\\p{L}\\p{N}])`, 'iu');

/** It is not said to be so, or no longer. Nothing is offered then. */
const NOT_SO = any([
  'not', 'never', 'no longer', 'no more', 'cannot', "\\p{L}+n['’]t", 'without', 'if', 'unless', 'whether', 'suppose', 'supposing', 'assuming', 'imagine', 'pretend', 'what if',
  'used to', 'formerly', 'former', 'previously', 'previous', 'ex', '(?<!years? )old', 'left', 'leaves', 'leaving', 'quit', 'quits', 'resigned', 'retired', 'fired', 'dismissed', 'departed', 'stop', 'stops', 'stopped', 'ended', 'ends', 'expired', 'wish', 'would', 'could have',
  'wrong', 'incorrect', 'mistaken', 'mistake', 'typo', 'outdated', 'obsolete', 'invalid', 'fake', 'instead of', 'rather than', 'hardly', 'anything but', '(?<=[,;–-]\\s?)no', 'i mean',
  'remove', 'removes', 'removed', 'delete', 'deleted', 'erase', 'clear', 'cancel', 'cancels', 'cancell?ed', 'drop', 'undo', 'discard', 'forget', 'disconnect', 'unlink', 'separate',
  'không', 'chưa', 'chẳng', 'đừng', 'nếu', 'giả sử', 'giả như', 'ví dụ', 'trừ khi', 'liệu', 'từng', 'trước đây', 'trước kia', 'hồi trước', 'nghỉ', 'thôi', 'ngừng', 'dừng', 'ngưng', 'hết', 'rời', 'rời khỏi', 'bỏ', 'xóa', 'xoá', 'gỡ', 'hủy', 'huỷ', 'ngắt', 'quên', 'sai', 'nhầm', 'lộn', 'cũ', 'cựu', '(?<!tác )giả', 'chấm dứt', 'kết thúc', 'ước gì',
].join('|'));
/** Said with a doubt, about later, or as somebody else's words. It is only offered. */
const DOUBT = any([
  'maybe', 'perhaps', 'possibly', 'probably', 'likely', 'might', '(?<!\\d\\s)(?<!\\d(?:st|nd|rd|th)\\s)may(?!\\s+\\d)', 'could', 'should', 'seems?', 'apparently', 'supposedly', 'guess', 'think', 'thinks', 'believe', 'believes', 'suspect', 'assume', 'not sure', 'unsure', 'i heard', 'heard', 'rumou?r',
  'says?', 'said', 'told', 'tells', 'claims?', 'claimed', 'according to', 'writes', 'wrote', 'reports?', 'reported', 'reads',
  'will', 'going to', 'about to', 'plans? to', 'wants? to', 'hopes? to', 'until', 'was', 'were', 'story', 'example', 'joke', 'dream',
  'có lẽ', 'có thể', 'chắc', 'hình như', 'dường như', 'nghe nói', 'nghe đồn', 'đoán', 'nghĩ', 'tin rằng', 'cho rằng', 'không chắc', 'nói', 'bảo', 'kể', 'theo lời', 'theo như', 'viết', 'sẽ', 'sắp', 'muốn', 'dự định', 'cho đến', 'đến khi', 'nên', 'truyện', 'mơ',
].join('|'));

export type Hold = 'question' | 'not' | 'doubt' | null;
/** What holds a sentence back from being taken as a plain statement. `apart` is text in it that is only a name or a title. */
export function holdOf(sentence: string, apart: string[] = []): Hold {
  // The words of an address say nothing.
  let text = tidy(sentence).replace(/\S+@\S+/g, '…');
  for (const part of apart) {
    const at = placeOf(text, part);
    if (at >= 0) text = `${text.slice(0, at)}…${text.slice(at + lower(part).length)}`;
  }
  if (isQuestion(text) || /[?？]/.test(text)) return 'question';
  if (NOT_SO.test(text)) return 'not';
  return DOUBT.test(text) ? 'doubt' : null;
}

/** Asks for work on a text. What stands in the message is then that text, wherever it stands. */
const REWORK = any([
  'translat(?:e|es|ion|ing)', 'summari[sz]e', 'summary', 'rewrite', 'rephrase', 'paraphrase', 'proofread', 'grammar', 'spelling', 'draft', 'write (?:an?|the|this|him|her|them) .{0,40}', 'fix (?:this|the) (?:text|sentence)', 'correct (?:this|the) (?:text|sentence)',
  '(?<!giao )(?<!phiên )dịch(?! (?:vụ|bệnh|tễ|chuyển))', 'phiên dịch', 'tóm tắt', 'viết lại', 'viết (?:thư|email|tin nhắn|câu|đoạn).{0,40}', 'diễn đạt', 'chính tả', 'ngữ pháp', 'sửa (?:câu|đoạn|văn|lỗi)',
].join('|'));
export function isRework(sentence: string, apart = '') {
  const [text, at] = [lower(sentence), apart ? placeOf(sentence, apart) : -1];
  return REWORK.test(at < 0 ? text : `${text.slice(0, at)}…${text.slice(at + lower(apart).length)}`);
}
/** A short sentence that takes back the one before it. */
const TAKEN_BACK = /^(?:no|nope|wait|sorry|actually|scratch|just kidding|kidding|that|this|it|không|khoan|nhầm|xin lỗi|à|số đó|cái đó|điều đó|đó)(?![\p{L}\p{N}])/iu;

/** Words that come from somewhere else, or that name something: quoted lines, quoted words, code and addresses. */
const QUOTED = [/```[\s\S]*?(?:```|$)/g, /`[^`\n]*`/g, /^[ \t]*>[^\n]*(?:\n|$)/gm, /"[^"]*(?:"|$)/g, /„[^“”]*(?:[“”]|$)/g, /‚[^‘’\n]*(?:[‘’]|$)/g, /“[^”]*(?:”|$)/g, /«[^»]*(?:»|$)/g, /»[^«]*(?:«|$)/g,
  /[「『《〈][^」』》〉]*(?:[」』》〉]|$)/g, /(?<![\p{L}\p{N}])['‘](?=\S)[^\n]*['’](?![\p{L}\p{N}])/gu, /\bhttps?:\/\/\S+/gi];

export const withoutQuotes = (text: string, keep: (quote: string) => boolean = () => false) => QUOTED.reduce((rest, pattern) => rest.replace(pattern, (match) => keep(match) ? match : match.endsWith('\n') ? '\n' : ' … '), text);

export interface Sentence {
  text: string;
  hold: Hold;
  /** A question stands before it, so it can be part of what was asked about. */
  after: boolean;
  /** A line that ends with a colon stands before it, as over a text from somewhere else. Null without one. */
  under: string | null;
  /** The next sentence takes it back. */
  withdrawn: boolean;
  /** The message was not typed as a whole, so it can hold somebody else's text. */
  pasted: boolean;
}

export const OWN_LIMITS = { sentences: 12, sentence: 400 } as const;

/**
 * The person's own words in a message. A title in [[ ]] is a name, whatever it says, so it becomes a sign without words.
 * So does a quote that is exactly the title of a record: Mark "Approve the drawings" as done.
 */
export function ownWords(message: string, typed: boolean, isTitle: (text: string) => boolean = () => false) {
  const named: string[] = [];
  const sign = (title: string) => { named.push(title); return `Record${named.length}`; };
  let text = normalized(message).replace(/\[\[([^[\]\n]{1,300})\]\]/g, (_, title: string) => sign(title.split('|')[0]!.trim()))
    .replace(/"([^"\n]{1,300})"|“([^“”\n]{1,300})”|„([^„“”\n]{1,300})[“”]|«([^«»\n]{1,300})»/g, (quote, ...parts: (string | undefined)[]) => {
      const title = parts.slice(0, 4).find((part) => part !== undefined)!.trim();
      return isTitle(title) ? sign(title) : quote;
    });
  text = withoutQuotes(text);
  // Several lines after one that ends with a colon are most likely a text from somewhere else.
  const lines = text.split('\n');
  const head = lines.findIndex((line, index) => /[:：]\s*$/.test(line) && lines.slice(index + 1).some((next) => next.trim()));
  const long = head >= 0 && lines.slice(head + 1).filter((next) => next.trim()).length > 1;
  const parts = [...splitSentences(lines.slice(0, head < 0 ? undefined : head + 1).join('\n')).map((part) => ({ part, under: null as string | null })),
    ...(head >= 0 && !long ? splitSentences(lines.slice(head + 1).join('\n')).map((part) => ({ part, under: tidy(lines[head]!) })) : [])];
  const sentences: Sentence[] = [];
  let after = false;
  for (const { part, under } of parts.slice(0, OWN_LIMITS.sentences)) {
    if (part.length > OWN_LIMITS.sentence || !/\p{L}/u.test(part)) continue;
    const hold = holdOf(part);
    const last = sentences.at(-1);
    if (last && part.split(/\s+/).length <= 6 && TAKEN_BACK.test(part) && !/\d{3}/.test(part)) last.withdrawn = true;
    sentences.push({ text: part, hold, after, under, withdrawn: false, pasted: !typed });
    after ||= hold === 'question';
  }
  return { sentences, named };
}

/** Names Lumen's own fields have on screen in the other language, and what the connection for one is called. */
const FIELD_NAMES: Record<string, string[]> = {
  title: ['tiêu đề'], name: ['họ tên', 'tên'], email: ['e-mail', 'thư điện tử'], phone: ['phone number', 'number', 'mobile', 'mobile number', 'cell', 'điện thoại', 'số điện thoại', 'sđt', 'số di động', 'số'],
  organisation: ['organization', 'company', 'employer', 'workplace', 'tổ chức', 'công ty', 'nơi làm việc'], birthday: ['sinh nhật', 'ngày sinh'], priority: ['mức ưu tiên', 'ưu tiên'], due_date: ['due', 'hạn'], done: ['finished', 'completed', 'complete', 'đã xong', 'xong', 'hoàn thành'], status: ['trạng thái'],
};
/** What Lumen calls the connection between a person and where they work. */
export const WORKS_AT = { en: 'works at', vi: 'làm việc tại' } as const;
export const isWorksAt = (label: string) => Object.values(WORKS_AT).some((name) => name === lower(label));
export const vietnamese = (text: string) => /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/iu.test(text.normalize('NFC'));

/** Every name a field goes by. */
export const fieldNames = (field: { key: string; label: string }) =>
  [...new Set([field.label, field.key.replaceAll('_', ' '), ...(FIELD_NAMES[field.key] ?? []), ...(field.key === 'organisation' ? Object.values(WORKS_AT) : [])].map(lower))];

/** One of something in a dataset, as the dataset itself is called: a task for Tasks. */
const ONE: Record<string, string[]> = { tasks: ['task', 'to-do', 'reminder', 'remind', 'công việc', 'việc cần làm', 'nhắc', 'nhắc nhở'], notes: ['note', 'ghi chú'], contacts: ['contact', 'liên hệ', 'danh bạ'] };
export function datasetNames(collection: { name: string; kind: string }) {
  const name = lower(collection.name);
  return [...new Set([name, ...(name.length > 3 && name.endsWith('ies') ? [`${name.slice(0, -3)}y`] : name.length > 3 && name.endsWith('s') ? [name.slice(0, -1)] : []), ...(ONE[collection.kind] ?? [])])];
}
type Dataset = Parameters<typeof datasetNames>[0];
/** The first and the last word of a name can stand for it: "việc" for "việc cần làm". */
export const ends = (name: string) => [name, name.split(' ')[0]!, name.split(' ').at(-1)!];
const ADD = 'add|create|make|save|put|remind|set|thêm|tạo|lưu|ghi|nhắc|đặt';
const [ASKS, NEW] = [any(`${ADD}|need|want|cần`), any('new|note|mới')];
/** Asks for a new entry. "New" alone does not, because an email can be new as well: then it has to say what is. */
export const asksFor = (text: string, dataset: Dataset) => ASKS.test(lower(text)) || (NEW.test(lower(text)) && datasetNames(dataset).some((name) => says(text, name)));
const LEAD = '^(?:(?:hi|ok|okay|also|so|and|now|vậy|giờ),?\\s+)?(?:(?:please|(?:can|could) you(?: please)?|hãy|giúp (?:tôi|mình)),?\\s+)?';
/** Asks in the form of a question to have something done: "Can you add a task", "Bạn sửa số của Mai được không". */
const TO_DO = new RegExp(`${LEAD}(?:bạn (?:có thể )?)?(?:${ADD}|change|update|correct|rename|connect|link|mark|sửa|đổi|cập nhật|kết nối|liên kết|đánh dấu)(?![\\p{L}\\p{N}])`, 'iu');
export const asksToDo = (text: string) => TO_DO.test(lower(text));
/** Nothing but "Please," or "Ok,". */
export const isLead = (text: string) => new RegExp(`${LEAD}$`, 'iu').test(text);
const SMALL = '(?:\\s+(?:an?|the|this|these|another|new|to|my|our|in|into|on|it|me|us|list|một|cái|giúp|cho|tôi|mình|vào|mới|này|danh sách))*';
/** The words before a colon ask for an entry of this kind and say nothing else: "Add a contact", "Add this to my tasks", "New task". Not "Linh asks you to add a contact", "Make Linh's contact happy". */
export function asksInto(text: string, dataset: Dataset) {
  const [head, names] = [lower(text).replace(/\s*[:：]$/, '').split(/[.!]\s+/).at(-1)!, datasetNames(dataset)];
  const kinds = names.flatMap(ends).map(escape).join('|');
  const asks = new RegExp(`${LEAD}(?:(?:i|tôi|mình) (?:want to|need to|muốn|cần)\\s+)?(?:(?:${ADD})${SMALL}\\s+(?:${kinds})${SMALL}(?:\\s+(?:from|for|của|từ)\\s.*)?|(?:remind|nhắc)\\s+(?:me|us|tôi|mình)(?:\\s+\\p{L}+)?)$`, 'iu');
  return (asks.test(head) && names.flatMap(ends).some((name) => says(head, name))) || names.some((name) => [`new ${name}`, `${name} mới`].includes(head));
}
/** An order to mark something as done, in the words around its title: "Mark as done", "Đánh dấu hoàn thành". Not "I need to complete". */
export const marksAs = (text: string, names: readonly string[]) =>
  new RegExp(`${LEAD}(?:mark|set|change|đánh dấu|đổi|chuyển)(?:\\s+(?:as|to|now|là|thành|sang))*\\s+(?:${names.map(escape).join('|')})$`, 'iu').test(text);
/** "Tick off" says so too, but less clearly. "Untick" and "reopen" say the opposite, so no other word counts. */
export const TICKS_OFF = new RegExp(`${LEAD}(?:tick|check|cross)\\s+off$`, 'iu');
/** What the button for a connection says. */
export const CONNECT_NAMES = ['connect', 'link', 'kết nối', 'liên kết'];

const SELF = new Set(['i', 'me', 'my', 'mine', 'myself', 'we', 'us', 'our', 'the user', 'user', 'tôi', 'mình', 'tớ', 'em', 'của tôi', 'của mình', 'chúng tôi', 'chúng ta', 'bản thân']);
export const isSelf = (name: string) => SELF.has(lower(name).replace(/['’](?:m|ve|d|ll|s)$/, ''));

const PERSON = '(?:(?:anh|chị|cô|chú|bác|ông|bà|em|bạn|cậu) (?:ấy|ta)|he|she|they|it|họ|nó)';
/**
 * A sentence with a name in place of the pronoun, or null. The sentence may say only what a field of this one is: "Her new
 * number is ...", "Số mới của chị ấy là ...", "She has the phone ...". In "She gave me his number" and "Linh is back and
 * her number is" it is somebody else's.
 */
export function forPronoun(sentence: string, name: string, value: string, fields: ReadonlySet<string>) {
  const text = tidy(sentence);
  const field = `(?:${[...fields].sort((a, b) => b.length - a.length).map(escape).join('|')})`;
  const is = `(?:\\s+(?:is|now|là|bây giờ|giờ|hiện))*\\s*:?\\s*(?:the\\s+)?${escape(tidy(value))}(?![\\p{L}\\p{N}])`;
  const put = (pattern: string, own = '') => { const found = new RegExp(pattern, 'diu').exec(text)?.indices?.[1]; return found ? `${text.slice(0, found[0])}${name}${own}${text.slice(found[1])}` : null; };
  return put(`^(his|her|their|its)\\s+(?:(?:new|current|own|work|home|private|personal|mobile|main)\\s+)*${field}${is}`, "'s")
    ?? put(`^${field}(?:\\s+(?:mới|hiện tại))?\\s+(?:của\\s+)?(${PERSON})${is}`)
    ?? put(`^(${PERSON})\\s+(?:\\p{L}+\\s+)?(?:(?:the|an?|new)\\s+)*${field}${is}`);
}

/** An answer that says it changed the person's records. It is only compared with what was saved, and never causes a change. */
const THING = '(?=[^.!?\\n]{0,80}(?<!\\p{L})(?:records?|contacts?|tasks?|notes?|datasets?|details|information|hồ sơ|bản ghi|liên hệ|công việc|ghi chú|thông tin|dữ liệu)(?!\\p{L}))';
const CLAIM = new RegExp([
  `(?<!\\p{L})(?:i|lumen)(?:['’]ve| have| has)?(?: just| now| also| already)* (?:updated|added|saved|created|changed|recorded|connected|linked|set|corrected)(?!\\p{L})${THING}`,
  "^\\W*(?:(?:ok|okay|sure|done|great|got it)\\W+)*(?:updated|added|saved|created|connected|linked)(?!\\p{L})",
  '(?<!\\p{L})your (?:records?|contacts?|tasks?|notes?) (?:has|have) (?:now |just )?been (?:updated|added|saved|created|changed|connected|linked)(?!\\p{L})',
  `(?<!\\p{L})(?:tôi|mình|lumen|em)(?: cũng)?(?: vừa| đã| vừa đã| đã vừa)(?: mới)? (?:cập nhật|thêm|lưu|tạo|đổi|sửa|ghi lại|kết nối|liên kết)(?!\\p{L})${THING}`,
  '^\\W*(?:(?:ok|được|vâng|dạ|xong)\\W+)*đã (?:cập nhật|thêm|lưu|tạo|đổi|sửa|kết nối|liên kết)(?!\\p{L})',
].join('|'), 'iu');
/** Only the first part counts: an answer that did something says so at once, and records are quoted later. */
export const claimsChange = (answer: string) => CLAIM.test(normalized(answer.slice(0, 400)));
/** Whether an answer ends by offering to change records, so that a yes was meant for that. */
const OFFER = any('add|save|update|create|record|connect|link|change|correct|set|thêm|lưu|cập nhật|tạo|ghi|liên kết|kết nối|đổi|sửa');
export const endsOffering = (answer: string) => {
  const last = /[^.!?？\n]*[?？]\s*$/.exec(answer.trimEnd().slice(-300))?.[0];
  return Boolean(last && OFFER.test(last));
};
