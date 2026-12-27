import { MAIL_NOTES, type MailNote } from '../data/mail-notes';

/** Emails and presentations as Lumen wrote them down when it read them, taken apart again for a preview. Nothing here opens the file. */

export interface MailText { subject: string; about: { label: 'from' | 'to' | 'cc' | 'bcc' | 'replyTo' | 'date'; value: string }[]; /** What is missing in it. */ notes: MailNote[]; body: string; files: { name: string; read: boolean; text?: string }[] }
const LABELS = { From: 'from', To: 'to', Cc: 'cc', Bcc: 'bcc', 'Reply-To': 'replyTo', Date: 'date' } as const;

/** Undefined when the text does not start the way an email is written down. */
export function mailOf(text: string): MailText | undefined {
  const start = text.trimStart();
  const end = start.indexOf('\n\n');
  const mail: MailText = { subject: '', about: [], notes: [], body: end < 0 ? '' : start.slice(end).trim(), files: [] };
  for (const line of (end < 0 ? start : start.slice(0, end)).split('\n')) {
    const [, label, value] = /^([A-Z][A-Za-z-]+): (.*)$/.exec(line) ?? [];
    if (label === 'Subject') mail.subject = value!;
    else if (label === 'Note') mail.notes = (Object.keys(MAIL_NOTES) as MailNote[]).filter((note) => value!.includes(MAIL_NOTES[note]));
    // A name with a comma stands in quotes.
    else if (label === 'Attachments') mail.files = [...value!.matchAll(/(?:^|, )(?:"([^"]*)"|([^,]*?))( \(not read\))?(?=, |$)/g)].map(([, quoted, plain, unread]) => ({ name: quoted ?? plain!, read: !unread }));
    else if (label && Object.hasOwn(LABELS, label)) mail.about.push({ label: LABELS[label as keyof typeof LABELS], value: value! });
  }
  if (!mail.subject && !mail.about.length) return undefined;
  // What was read of the attachments stands at the end, each below its name. The last one is looked for first.
  for (const file of [...mail.files].reverse()) {
    if (!file.read) continue;
    const above = `${file.name}:\n`;
    const at = mail.body.startsWith(above) ? 0 : mail.body.lastIndexOf(`\n\n${above}`);
    if (at < 0) continue;
    file.text = mail.body.slice(at).trimStart().slice(above.length).trim();
    mail.body = mail.body.slice(0, at).trim();
  }
  return mail;
}

export interface SlideText { number: number; title: string; hidden: boolean; lines: string[]; notes: string }

/** `before`: what stands above the first slide, such as who made it. */
export function slidesOf(text: string): { before: string; slides: SlideText[] } | undefined {
  const slides: SlideText[] = [];
  const before: string[] = [];
  let noting = false;
  let last = '';
  for (const line of text.split('\n')) {
    const [whole, number, hidden, title = ''] = /^Slide (\d{1,5})( \(hidden\))?(?:: (.*))?$/.exec(line) ?? [];
    // A line on a slide can read the same. A new slide follows an empty line, and its number is higher.
    if (whole && (!slides.length || !last) && Number(number) > (slides.at(-1)?.number ?? 0)) {
      slides.push({ number: Number(number), title, hidden: Boolean(hidden), lines: [], notes: '' });
      noting = false;
    } else if (!slides.length) before.push(line);
    else {
      const slide = slides.at(-1)!;
      if (!noting && line.startsWith('Notes: ')) { noting = true; slide.notes = line.slice(7); }
      else if (noting) slide.notes += `\n${line}`;
      else if (line.trim()) slide.lines.push(line);
    }
    last = line.trim();
  }
  for (const slide of slides) slide.notes = slide.notes.trim();
  return slides.length ? { before: before.join('\n').trim(), slides } : undefined;
}
