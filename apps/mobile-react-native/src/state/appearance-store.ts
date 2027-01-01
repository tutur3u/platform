import type { Locale } from '../l10n';
import { isRecord, type JsonRecord } from '../logic/shared/json';
import { Store } from './store';

/** How the app looks on this phone, whoever is signed in. */
export interface Appearance {
  /** `auto` is the language of the phone. */
  readonly language: Locale | 'auto';
  /** `auto` is light or dark as the phone is. */
  readonly theme: 'light' | 'dark' | 'auto';
}

/** The one file it is kept in. Both throw when the phone cannot do it. */
export interface AppearanceFile {
  /** Null when there is none. */
  read(): string | null;
  write(text: string): void;
}

/** Everything that cannot be read is as the phone has it. */
function read(file: AppearanceFile): Appearance {
  let kept: unknown = null;
  try {
    kept = JSON.parse(file.read() ?? 'null');
  } catch {
    // The person can choose again, which replaces the file.
  }
  const { language, theme }: JsonRecord = isRecord(kept) ? kept : {};
  return {
    language: language === 'en' || language === 'vi' ? language : 'auto',
    theme: theme === 'light' || theme === 'dark' ? theme : 'auto',
  };
}

/** The file holds these two values and nothing about an account. */
export class AppearanceStore extends Store<Appearance> {
  constructor(private readonly file: AppearanceFile) {
    super(read(file));
  }

  /** False when the phone could not keep it; then nothing changes. */
  readonly choose = (change: Partial<Appearance>): boolean => {
    const { language, theme } = { ...this.getSnapshot(), ...change };
    try {
      this.file.write(JSON.stringify({ language, theme }));
    } catch {
      return false;
    }
    this.set({ language, theme });
    return true;
  };
}
