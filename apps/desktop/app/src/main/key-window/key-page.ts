/** Where a server runs. The engine finds it out from the address itself. */
export type ServerPlace = 'device' | 'network' | 'cloud';

/** A server that the person added, or will. */
export type ServerKey = {
  /** The whole address, as it will be asked. */
  address: string;
  place: ServerPlace;
  /** A key is saved already, so it can be removed too. */
  hasKey: boolean;
};
/** A new key for one of the services that Lumen knows. */
export type ServiceKey = {
  service: string;
  /** The name that the person gave this key. */
  label: string;
  /** Work without a question goes on with it, once the key is allowed. */
  works: boolean;
};
/** What the window with the key asks about. */
export type KeyQuestion = ServerKey | ServiceKey;

/** Only a server has one key that this window can remove. */
export const mayRemove = (question: KeyQuestion): boolean =>
  'hasKey' in question && question.hasKey;

/** Visible characters without spaces, as Lumen takes them. */
export const isKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[\x21-\x7e]{8,512}$/.test(value);

const en = {
  title: 'Key for this AI server',
  service: (service: string) => `Add a key for ${service}`,
  name: (label: string) => `Name: “${label}”`,
  only: (service: string) =>
    `Lumen uses the key only for requests to ${service}. They can cost money there.`,
  warning:
    'Your key is saved on this Mac. Another program running under your Mac account could read it. Use a key with a low spending limit.',
  works: (service: string) =>
    `After your first question to ${service}, Lumen may also use this key for background work, unless you ended that in Lumen.`,
  key: 'Key',
  sent: 'Tuturuuu sends the key to this address and nowhere else.',
  /** Without https nothing shows which program answers there. */
  another:
    'If this server isn’t running, another program on this Mac could get the key in its place.',
  /** For a server that isn’t added yet. */
  later: 'When the server is added:',
  kept: 'The key is saved in the keychain of this Mac.',
  form: '8 to 512 characters, without spaces or accented letters',
  yes: 'Continue',
  save: 'Save',
  remove: 'Remove the saved key',
  no: 'Cancel',
};
const vi: typeof en = {
  title: 'Khóa của máy chủ AI này',
  service: (service) => `Thêm khóa ${service}`,
  name: (label) => `Tên: “${label}”`,
  only: (service) =>
    `Lumen chỉ dùng khóa cho các yêu cầu tới ${service}. Các yêu cầu này có thể tốn tiền ở đó.`,
  warning:
    'Khóa của bạn được lưu trên máy Mac này. Một chương trình khác chạy dưới tài khoản Mac của bạn có thể đọc được khóa. Hãy dùng khóa có hạn mức chi tiêu thấp.',
  works: (service) =>
    `Sau câu hỏi đầu tiên của bạn tới ${service}, Lumen cũng có thể dùng khóa này cho việc chạy nền, trừ khi bạn đã tắt quyền này trong Lumen.`,
  key: 'Khóa',
  sent: 'Tuturuuu chỉ gửi khóa tới địa chỉ này, không gửi đi đâu khác.',
  another:
    'Nếu máy chủ này không chạy, một chương trình khác trên máy Mac này có thể nhận khóa thay cho nó.',
  later: 'Khi máy chủ được thêm:',
  kept: 'Khóa được lưu trong chuỗi khóa của máy Mac này.',
  form: '8 đến 512 ký tự, không có dấu cách và chữ có dấu',
  yes: 'Tiếp tục',
  save: 'Lưu',
  remove: 'Gỡ khóa đã lưu',
  no: 'Hủy',
};
const PLACE: Record<'en' | 'vi', Record<ServerPlace, string>> = {
  en: {
    device:
      'It runs on this Mac. Tuturuuu can’t see whether it passes on what it gets, the key included.',
    network: 'It runs in your network, not on this Mac.',
    cloud: 'It is on the internet.',
  },
  vi: {
    device:
      'Máy chủ chạy trên máy Mac này. Tuturuuu không biết được máy chủ có chuyển tiếp những gì nhận được, kể cả khóa, hay không.',
    network: 'Máy chủ nằm trong mạng của bạn, không phải trên máy Mac này.',
    cloud: 'Máy chủ nằm trên internet.',
  },
};

const escaped = (text: string) =>
  text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);

type Words = typeof en;
const linesFor = (
  question: KeyQuestion,
  isSaved: boolean,
  t: Words,
  language: 'en' | 'vi'
): string[] => {
  if ('service' in question) {
    const { service, label, works } = question;
    const lines = [t.name(label), `${t.only(service)} ${t.warning}`];
    return works ? [...lines, t.works(service)] : lines;
  }
  const { address, place } = question;
  const canBeTaken = place === 'device' && address.startsWith('http:');
  const lines = [address, `${PLACE[language][place]} ${t.sent}`];
  const kept = isSaved ? t.kept : `${t.later} ${t.kept}`;
  return canBeTaken ? [...lines, t.another, kept] : [...lines, kept];
};

/**
 * The page of that window. It has no script and can load nothing: the preload
 * takes the key from its field.
 */
export function keyPage(
  question: KeyQuestion,
  isSaved: boolean,
  language: 'en' | 'vi'
): string {
  const t = language === 'vi' ? vi : en;
  const title =
    'service' in question ? escaped(t.service(question.service)) : t.title;
  const [first = '', ...lines] = linesFor(question, isSaved, t, language).map(
    escaped
  );
  return `<!doctype html>
<html lang="${language}">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'">
<title>${title}</title>
<style>
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; padding: 20px; background: Canvas; color: CanvasText; font: 13px/18px system-ui; cursor: default; }
h1 { margin: 0 0 8px; font-size: 15px; line-height: 20px; }
p { margin: 0 0 8px; }
.address { overflow-wrap: anywhere; font-weight: 600; user-select: text; }
label { display: block; margin: 12px 0 4px; font-weight: 600; }
input { width: 100%; padding: 6px 8px; font: 13px/18px ui-monospace, monospace; }
small { display: block; margin-top: 4px; font-size: 12px; opacity: .75; }
footer { display: flex; gap: 8px; margin-top: 16px; }
footer span { flex: 1; }
button { padding: 4px 12px; font: 13px/18px system-ui; }
</style>
<form>
<h1>${title}</h1>
<p class="address">${first}</p>
${lines.map((line) => `<p>${line}</p>`).join('\n')}
<label for="key">${t.key}</label>
<input id="key" type="password" required autofocus autocomplete="off" spellcheck="false" minlength="8" maxlength="512" pattern="[!-~]{8,512}" title="${t.form}" aria-describedby="form">
<small id="form">${t.form}</small>
<footer>${mayRemove(question) ? `<button type="button" id="remove">${t.remove}</button>` : ''}<span></span><button type="button" id="cancel">${t.no}</button><button type="submit">${isSaved ? t.save : t.yes}</button></footer>
</form>
</html>`;
}
