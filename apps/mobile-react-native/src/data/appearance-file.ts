import { File, Paths } from 'expo-file-system';
import type { AppearanceFile } from '../state/appearance-store';

const open = () => new File(Paths.document, 'tuturuuu-rn-appearance.json');

export const appearanceFile: AppearanceFile = {
  read: () => {
    const file = open();
    return file.exists ? file.textSync() : null;
  },
  write: (text) => open().write(text),
};
