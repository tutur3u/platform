import { File, Paths } from 'expo-file-system';

/** One small text in the app's own folder. Both throw when the phone cannot. */
export interface SmallFile {
  /** Null when there is none. */
  read(): string | null;
  write(text: string): void;
}

/** A write that fails halfway leaves the earlier file as it was. */
export function smallFile(name: string): SmallFile {
  const kept = () => new File(Paths.document, `${name}.json`);
  const next = () => new File(Paths.document, `${name}.new.json`);
  return {
    read: () => {
      // The phone deletes the first file before it moves the second one there.
      const file = [kept(), next()].find(({ exists }) => exists);
      return file ? file.textSync() : null;
    },
    write: (text) => {
      const file = next();
      file.write(text);
      file.moveSync(kept(), { overwrite: true });
    },
  };
}
