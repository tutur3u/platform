import { type SheetPage, sheetPage } from './sheet-page.ts';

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
  kept: 'Your keys are saved on this Mac, protected by Keychain.',
  cost: (service: string) =>
    `The key is sent only to ${service}, where requests can cost money. Use a key with a low spending limit: another program running under your Mac account could read it.`,
  works: (service: string) =>
    `After your first question to ${service}, Lumen may also use this key for background work, unless you ended that in Lumen.`,
  key: 'Key',
  paste: 'Paste your key',
  sent: 'Tuturuuu sends the key to this address and nowhere else.',
  /** Without https nothing shows which program answers there. */
  another:
    'If this server isn’t running, another program on this Mac could get the key in its place.',
  form: 'That doesn’t look like a key. Copy it again: 8 to 512 characters, without spaces or accented letters.',
  yes: 'Continue',
  save: 'Save key',
  saving: 'Saving…',
  remove: 'Remove the saved key',
  no: 'Cancel',
};
const vi: typeof en = {
  title: 'Khóa của máy chủ AI này',
  service: (service) => `Thêm khóa ${service}`,
  kept: 'Khóa của bạn được lưu trên máy Mac này và được Keychain bảo vệ.',
  cost: (service) =>
    `Khóa chỉ được gửi tới ${service}, và các yêu cầu ở đó có thể tốn tiền. Hãy dùng khóa có hạn mức chi tiêu thấp: một chương trình khác chạy dưới tài khoản Mac của bạn có thể đọc được khóa.`,
  works: (service) =>
    `Sau câu hỏi đầu tiên của bạn tới ${service}, Lumen cũng có thể dùng khóa này cho việc chạy nền, trừ khi bạn đã tắt quyền này trong Lumen.`,
  key: 'Khóa',
  paste: 'Dán khóa của bạn',
  sent: 'Tuturuuu chỉ gửi khóa tới địa chỉ này, không gửi đi đâu khác.',
  another:
    'Nếu máy chủ này không chạy, một chương trình khác trên máy Mac này có thể nhận khóa thay cho nó.',
  form: 'Nội dung này không giống một khóa. Hãy sao chép lại: 8 đến 512 ký tự, không có dấu cách và chữ có dấu.',
  yes: 'Tiếp tục',
  save: 'Lưu khóa',
  saving: 'Đang lưu…',
  remove: 'Gỡ khóa đã lưu',
  no: 'Hủy',
};
/** What every window for a key says in the same words. */
export const sheetWords = (language: 'en' | 'vi') => {
  const { key, paste, save, saving, no } = language === 'vi' ? vi : en;
  return { label: key, placeholder: paste, save, saving, cancel: no };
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

const linesFor = (question: KeyQuestion, language: 'en' | 'vi'): string[] => {
  const t = language === 'vi' ? vi : en;
  if ('service' in question) {
    const { service, works } = question;
    // The list of keys behind this window says where they are kept.
    return works ? [t.cost(service), t.works(service)] : [t.cost(service)];
  }
  const { address, place } = question;
  const canBeTaken = place === 'device' && address.startsWith('http:');
  const lines = [address, `${PLACE[language][place]} ${t.sent}`];
  return canBeTaken ? [...lines, t.another, t.kept] : [...lines, t.kept];
};

/** The page of that window for this question. */
export function keyPage(
  question: KeyQuestion,
  isSaved: boolean,
  language: 'en' | 'vi',
  drawn: Pick<SheetPage, 'look' | 'isDark'>
): string {
  const t = language === 'vi' ? vi : en;
  return sheetPage({
    ...sheetWords(language),
    ...{ language, ...drawn },
    title: 'service' in question ? t.service(question.service) : t.title,
    lines: linesFor(question, language),
    pattern: '[!-~]{8,512}',
    problem: t.form,
    save: isSaved ? t.save : t.yes,
    ...(mayRemove(question) && { remove: t.remove }),
  });
}
