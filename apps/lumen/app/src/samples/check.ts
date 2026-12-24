import { pictureProblem } from '../chat-files/types';
import { parseDocument } from '../data/document-parse';
import { RAW_MAX_BYTES } from '../data/raw-types';
import { LIMITS } from '../domain/fields';
import { listZip } from '../mind/files';
import { openPack, readAs } from './catalog';
import { isPicture, type SamplePack, sampleType } from './types';

/** Names that nobody can own, so no address in a pack leads to someone. */
const NOBODY = /(^|\.)(example\.(com|org|net)|example|test|invalid|localhost)$/i;
const FIELDS = new Set(['format', 'id', 'name', 'story', 'notice', 'inside', 'questions', 'preview', 'files', 'bytes', 'unpacked', 'sha256', 'version']);
const plain = (text: string) => text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

/** Every host in a text, from addresses of pages and of mail. */
function hosts(text: string) {
  return [...text.matchAll(/\bhttps?:\/\/(?:[^\s/@"'<>]*@)?([^\s/:"'<>)\]},;?#]+)|\bwww\.([^\s/:"'<>)\]},;?#]+)|[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/giu)]
    .map(([, page, short, mail]) => (page ?? short ?? mail)!.replace(/\.+$/, ''));
}
/**
 * Numbers that a phone could dial: with a country code, or as a Vietnamese mobile. One stands on one line, and a mobile is
 * parted in one way only. Otherwise the cells of a table next to each other, such as "035 46.500 48", would count as one.
 */
const phones = (text: string) => [...text.matchAll(/(?<![\w-])(?:\+\d(?:[ \u00a0.-]?\d){8,13}|0[35789](?:[ \u00a0.-]?\d){8})(?![\w-])/g)].map(([number]) => number)
  .filter((number) => number.startsWith('+') || new Set(number.match(/\D/g)).size <= 1);

/** The parts of an Office file are looked into as well, since they also say who made it and where. */
async function parts(path: string, bytes: Buffer) {
  if (!/\.(docx|xlsx|pptx)$/i.test(path)) return [bytes];
  return Promise.all(listZip(bytes).files.map((part) => part.read()));
}

const readable = (bytes: Buffer) => bytes.toString('utf8');
/** What stands between the tags of a slide. */
const between = (xml: string) => [...xml.matchAll(/>([^<]*)/g)].map(([, text]) => text).join('');
/** The words of a mail or of slides without their form, so nothing in them goes unseen while Lumen does not read them. */
async function words(path: string, bytes: Buffer) {
  if (sampleType(path) === 'pptx') {
    const slides = listZip(bytes).files.filter((part) => /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/.test(part.path));
    return (await Promise.all(slides.map(async (part) => between(readable(await part.read()).replace(/<\/a:p>/g, '\n'))))).join('\n');
  }
  const mail = readable(bytes);
  const packed = [...mail.matchAll(/^content-transfer-encoding:\s*base64[^]*?\r?\n\r?\n([a-z\d+/=\r\n]+)/gim)].map(([, body]) => readable(Buffer.from(body!, 'base64')));
  const quoted = Buffer.from(mail.replace(/=\r?\n/g, '').replace(/=([\dA-F]{2})/g, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16))), 'latin1');
  return [mail, readable(quoted), ...packed].join('\n');
}

/** What is wrong with a picture or a video, which have no words to look through. */
function media(path: string, bytes: Buffer) {
  const raw = bytes.toString('latin1');
  if (isPicture(sampleType(path))) return pictureProblem(bytes) ? 'a picture that cannot be shown' : /Exif\0|eXIf/.test(raw) ? 'notes of a camera' : undefined;
  return raw.slice(4, 8) !== 'ftyp' ? 'a video that cannot be played' : /\xa9xyz|location\.ISO6709/.test(raw) ? 'the place where it was made' : undefined;
}

/** What keeps a pack from being given to everyone. Run for every pack before it goes into a release. */
export async function checkPack(pack: SamplePack, zip: Buffer) {
  const problems: string[] = [];
  const extra = Object.keys(pack).filter((key) => !FIELDS.has(key));
  if (extra.length || pack.questions.some((item) => Object.keys(item).length !== 2)) problems.push(`more than questions: ${extra.join(', ')}`);
  let files: ReturnType<typeof openPack>;
  try { files = openPack(pack, zip); } catch { return [...problems, 'the zip is not the one described']; }
  const questions = pack.questions.map(({ text }) => plain(text));
  for (const file of files) {
    const say = (what: string) => problems.push(`${file.path}: ${what}`);
    if (file.size > RAW_MAX_BYTES) { say('too large'); continue; }
    const bytes = await file.read();
    const type = sampleType(file.path);
    let text = '';
    if (isPicture(type) || type === 'mp4') {
      const wrong = media(file.path, bytes);
      if (wrong) say(wrong);
    } else {
      const how = readAs(file.path);
      // The reader itself, without a process of its own for every file: these files are ours, and there are many.
      const read = await (how ? parseDocument(bytes, how).then((found) => found.text) : words(file.path, bytes)).then((found) => found.trim(), () => undefined);
      // A PDF without words is a scan, which can still be looked at.
      if (read === undefined || (!read && type !== 'pdf')) say('nothing to read');
      text = read ?? '';
    }
    if (readAs(file.path) && text.length > LIMITS.longtext) say(`${text.length} characters, more than a record holds`);
    // What is in the file but not in the text that Lumen keeps, such as a link or the foot of a slide.
    const source = type === 'html' ? bytes.toString('utf8') : type === 'pptx' ? await words(file.path, bytes) : '';
    for (const host of new Set(hosts(`${text}\n${source}`))) if (!NOBODY.test(host)) say(`an address that someone may own: ${host}`);
    for (const phone of new Set(phones(text))) say(`a number that someone may have: ${phone}`);
    if ((await parts(file.path, bytes)).some((part) => /\/(?:Users|home)\/\w|[a-z]:\\Users\\/i.test(part.toString('latin1')))) say('a folder of the computer it was made on');
    if (/answer|solution|đáp[\s_-]?án|lời[\s_-]?giải/iu.test(file.path.normalize('NFC')) || questions.some((question) => plain(text).includes(question))) say('a question or its answer');
  }
  return problems;
}
