import type { KeyProvider } from '../../shared/ai-models.ts';
import { UPDATE_TIMES } from '../../shared/updates.ts';
import { FROM_PAGE } from '../ai-models/values.ts';
import { type Check, oneOf, only, words, yesNo } from './check.ts';

const en = {
  accept: 'Agree to the terms for Val and turn it on?',
  withdraw: 'Turn Val off and delete its key from this Mac?',
  verify: 'Check whether this Mac can read your Val key?',
  list: 'Connect to Val and load its models?',
  listMore: 'This sends your key to Val.',
  use: 'Use another saved key for {provider}?',
  rename: 'Rename this {provider} key?',
  renameMore: 'New name: “{label}”',
  choose: 'Use this model for new chats?',
  chooseNone: 'Use no fixed model for new chats?',
  turnOn: 'Turn AI on in this app?',
  install: 'Install the update now?',
  installMore: 'Tuturuuu restarts.',
  download: 'Download version {version}?',
  retry: 'Try the update again?',
  autoOn: 'Update Tuturuuu automatically?',
  autoOff: 'Stop updating Tuturuuu automatically?',
  when: 'Change when updates are installed?',
  idle: 'When idle',
  ask: 'Ask first',
  quit: 'On next quit',
  yes: 'Continue',
  no: 'Cancel',
};
const vi: typeof en = {
  accept: 'Đồng ý với điều khoản của Val và bật Val?',
  withdraw: 'Tắt Val và xóa khóa của Val khỏi máy Mac này?',
  verify: 'Kiểm tra xem máy Mac này có đọc được khóa Val của bạn không?',
  list: 'Kết nối với Val và tải danh sách mô hình?',
  listMore: 'Khóa của bạn sẽ được gửi đến Val.',
  use: 'Dùng một khóa đã lưu khác cho {provider}?',
  rename: 'Đổi tên khóa {provider} này?',
  renameMore: 'Tên mới: “{label}”',
  choose: 'Dùng mô hình này cho các cuộc trò chuyện mới?',
  chooseNone: 'Không dùng mô hình cố định cho các cuộc trò chuyện mới?',
  turnOn: 'Bật AI trong ứng dụng này?',
  install: 'Cài đặt bản cập nhật ngay bây giờ?',
  installMore: 'Tuturuuu sẽ khởi động lại.',
  download: 'Tải phiên bản {version}?',
  retry: 'Thử cập nhật lại?',
  autoOn: 'Tự động cập nhật Tuturuuu?',
  autoOff: 'Ngừng tự động cập nhật Tuturuuu?',
  when: 'Thay đổi thời điểm cài đặt bản cập nhật?',
  idle: 'Khi không dùng Tuturuuu',
  ask: 'Hỏi trước',
  quit: 'Khi thoát ứng dụng',
  yes: 'Tiếp tục',
  no: 'Hủy',
};
type Texts = typeof en;
type Said = readonly [message: string, detail?: string];

const PROVIDERS: Record<KeyProvider, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  'tuturuuu-ai': 'Tuturuuu AI',
};
/** What the box shows of a page's own words: nothing hidden in it, and an end. */
const shown = (text: string, most: number) => {
  const plain = text.replace(/[^\P{C}\n]/gu, '').trim();
  return plain.length > most ? `${plain.slice(0, most)}…` : plain;
};
const put = (text: string, name: string, value: string) =>
  text.replace(`{${name}}`, () => value);

const onOff = only({ on: yesNo }) as Check<{ on: boolean }>;
const time = only({ when: oneOf(...UPDATE_TIMES) }) as Check<{
  when: (typeof UPDATE_TIMES)[number];
}>;
const version = only({ version: words(64, /^[\w.+ ()-]+$/) }) as Check<{
  version: string;
}>;

const QUESTIONS: Record<string, (t: Texts, value: unknown) => Said> = {
  'val.accept': (t) => [t.accept],
  'val.withdraw': (t) => [t.withdraw],
  'val.verify': (t) => [t.verify],
  'val.list': (t) => [t.list, t.listMore],
  'keys.use': (t, value) => {
    const { provider } = FROM_PAGE['keys.use'](value) as KeyOf;
    return [put(t.use, 'provider', PROVIDERS[provider])];
  },
  'keys.rename': (t, value) => {
    const { provider, label } = FROM_PAGE['keys.rename'](value) as KeyOf;
    return [
      put(t.rename, 'provider', PROVIDERS[provider]),
      put(t.renameMore, 'label', shown(label, 40)),
    ];
  },
  'models.choose': (t, value) => {
    const { chosen } = FROM_PAGE['models.choose'](value) as {
      chosen: { provider: string; model: string } | null;
    };
    return chosen
      ? [t.choose, shown(`${chosen.model} (${chosen.provider})`, 200)]
      : [t.chooseNone];
  },
  'models.turnOn': (t) => [t.turnOn],
  'settings.install': (t) => [t.install, t.installMore],
  'settings.accept': (t, value) => [
    put(t.download, 'version', version(value).version),
  ],
  'settings.retry': (t) => [t.retry],
  'settings.updateAuto': (t, value) => [onOff(value).on ? t.autoOn : t.autoOff],
  'settings.updateWhen': (t, value) => [t.when, t[time(value).when]],
};
type KeyOf = { provider: KeyProvider; label: string };

/**
 * The box before a call that a reported press asked for. It names what would be
 * done, and with what. Null: this call has no such box, or its values are not
 * what they have to be, so nothing is done.
 */
export function pressQuestion(
  name: string,
  value: unknown,
  language: 'en' | 'vi'
) {
  if (!Object.hasOwn(QUESTIONS, name)) return null;
  const t = language === 'vi' ? vi : en;
  try {
    const [text, detail] = QUESTIONS[name]?.(t, value) ?? [];
    if (!text) return null;
    return {
      type: 'question' as const,
      message: text,
      ...(detail && { detail }),
      buttons: [t.yes, t.no],
      // Return says no, so that a key pressed by habit agrees to nothing.
      defaultId: 1,
      cancelId: 1,
    };
  } catch {
    return null;
  }
}
