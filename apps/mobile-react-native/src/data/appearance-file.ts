import { File, Paths } from 'expo-file-system';
import type { AppearanceFile } from '../state/appearance-store';

const kept = () => new File(Paths.document, 'tuturuuu-rn-appearance.json');
const next = () => new File(Paths.document, 'tuturuuu-rn-appearance.new.json');

/** A write that fails halfway leaves the earlier file as it was. */
export const appearanceFile: AppearanceFile = {
  read: () => {
    // An iPhone deletes the first file before it moves the second one there.
    const file = [kept(), next()].find(({ exists }) => exists);
    return file ? file.textSync() : null;
  },
  write: (text) => {
    const file = next();
    file.write(text);
    file.moveSync(kept(), { overwrite: true });
  },
};
