import { LumenError } from '../errors';
import { storageName } from './key-slots';
import type { SecretStore } from './store';

/** How long a shown key stays on screen before its window closes by itself. */
export const VIEW_SECONDS = 30;

/**
 * A window of the operating system, outside the browser, that asks the person at this
 * computer before a key is read and then shows it. The key never passes through the
 * local API, so no web page, browser cache or log can hold it.
 */
export interface NativeKeyViewer {
  readonly supported: boolean;
  /**
   * Asks the owner: `show` only when they choose to show the key, `cancel` when they
   * decline or do not answer, `unavailable` when no window could be opened (no desktop
   * session, as over SSH).
   */
  confirm(text: { title: string; message: string; show: string; cancel: string }): Promise<'show' | 'cancel' | 'unavailable'>;
  /** Shows the key until it is hidden or `seconds` pass. Does not wait for that. */
  display(text: { title: string; value: string; hide: string }, seconds: number): void;
}

/** A text for AppleScript, in quotes. Labels and keys hold printable characters only. */
const quoted = (text: string) => `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;

/** Runs an AppleScript given on standard input, so nothing it holds appears in the process list. */
function osascript(script: string) {
  const child = Bun.spawn(['/usr/bin/osascript', '-'], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });
  child.stdin.write(script);
  child.stdin.end();
  return child;
}

/** The macOS viewer: two `display dialog` windows run by osascript. */
export const macViewer: NativeKeyViewer = {
  supported: process.platform === 'darwin',
  async confirm(text) {
    const child = osascript(
      `activate\ndisplay dialog ${quoted(text.message)} with title ${quoted(text.title)} with icon caution ` +
        `buttons {${quoted(text.cancel)}, ${quoted(text.show)}} default button ${quoted(text.cancel)} ` +
        `cancel button ${quoted(text.cancel)} giving up after 60\n`
    );
    const [output, errors, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (code === 0) return output.includes(`button returned:${text.show}`) && !output.includes('gave up:true') ? 'show' : 'cancel';
    // -128 is AppleScript's "User canceled"; any other failure means no window was shown.
    return errors.includes('(-128)') ? 'cancel' : 'unavailable';
  },
  display(text, seconds) {
    // The answer is not read: the window closes on Hide or after `seconds`.
    osascript(
      `activate\ndisplay dialog ${quoted(text.value)} with title ${quoted(text.title)} ` +
        `buttons {${quoted(text.hide)}} default button ${quoted(text.hide)} giving up after ${seconds}\n`
    );
  },
};

/** No native viewer: the owner is told where the key is kept instead. */
export const noViewer: NativeKeyViewer = {
  supported: false,
  confirm: async () => 'unavailable',
  display: () => {},
};

const TEXT = {
  en: {
    title: 'Lumen',
    message: (provider: string, label: string) =>
      `Show the ${provider} key "${label}" on this screen for ${VIEW_SECONDS} seconds? Anyone who can see your screen will see it.`,
    show: 'Show key',
    cancel: 'Cancel',
    hide: 'Hide',
    shown: (provider: string, label: string) => `${provider} key "${label}"`,
  },
  vi: {
    title: 'Lumen',
    message: (provider: string, label: string) =>
      `Hiện khóa ${provider} "${label}" trên màn hình này trong ${VIEW_SECONDS} giây? Ai nhìn thấy màn hình của bạn cũng sẽ thấy khóa.`,
    show: 'Hiện khóa',
    cancel: 'Hủy',
    hide: 'Ẩn',
    shown: (provider: string, label: string) => `Khóa ${provider} "${label}"`,
  },
};

let asking = false;
const declinedUntil = new WeakMap<SecretStore, number>();

export type ViewResult =
  | { result: 'shown' }
  | { result: 'declined' }
  | { result: 'keychain'; service: string; account: string }
  | { result: 'terminal'; command: string };

/**
 * Shows one saved key to the owner. With a native viewer, the owner confirms in a system
 * window before the key is read, and it is shown there only. Otherwise the answer says
 * where to look: the keychain entry, or the terminal command for the key file. The answer
 * never holds the key.
 */
export async function viewKey(
  store: SecretStore,
  viewer: NativeKeyViewer,
  provider: string,
  id: string,
  language: unknown
): Promise<ViewResult> {
  // After a refusal, asking again is answered before anything about the key is looked up.
  if (viewer.supported && performance.now() < (declinedUntil.get(store) ?? 0)) return { result: 'declined' };
  const definition = store.definitions.find((item) => item.name === provider);
  const slot = definition ? store.slots.find(provider, id) : null;
  if (!definition || !slot) throw new LumenError('unknown_key', 404, 'Unknown key name');
  const name = storageName(provider, id);
  // From records only: the keychain is read only after the owner chooses to show the key.
  if (!store.savedOnRecord(name)) throw new LumenError('key_not_set', 409, 'That key is not saved.');
  const text = TEXT[language === 'vi' ? 'vi' : 'en'];
  const label = slot.label || (language === 'vi' ? 'Mặc định' : 'Default');
  if (viewer.supported) {
    // One window at a time: a page that asks again and again cannot stack them.
    if (asking) throw new LumenError('key_view_open', 409, 'A window asking to show a key is already open.');
    asking = true;
    let answer: 'show' | 'cancel' | 'unavailable';
    try {
      answer = await viewer.confirm({
        title: text.title,
        message: text.message(definition.label, label),
        show: text.show,
        cancel: text.cancel,
      }).catch(() => 'unavailable' as const);
    } finally {
      asking = false;
    }
    if (answer === 'cancel') {
      declinedUntil.set(store, performance.now() + 10_000);
      return { result: 'declined' };
    }
    if (answer === 'show') {
      const value = await store.getStored(name);
      if (!value) throw new LumenError('key_not_set', 409, 'That key is not saved.');
      viewer.display({ title: text.shown(definition.label, label), value, hide: text.hide }, VIEW_SECONDS);
      return { result: 'shown' };
    }
    // No window could be opened: the owner is told where the key is kept instead.
  }
  if (store.backend === 'keychain') {
    const entry = store.keychainEntry(name);
    if (entry) return { result: 'keychain', ...entry };
  }
  return { result: 'terminal', command: `bun run lumen keys show ${provider} ${id}` };
}
