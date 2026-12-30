import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

/** Where path_provider puts Flutter's documents and support files. */
function flutterFolders(): Directory[] {
  const home = Paths.document;
  return Platform.OS === 'ios'
    ? [
        home,
        new Directory(home.parentDirectory, 'Library', 'Application Support'),
      ]
    : [new Directory(home.parentDirectory, 'app_flutter'), home];
}

const isBox = (entry: File | Directory) =>
  entry instanceof File &&
  entry.name.endsWith('.hive') &&
  (entry.size ?? 0) > 0;

/**
 * Whether the Flutter app left stored entries on this device. It only looks at
 * names and sizes. A folder that is there but cannot be listed counts as kept
 * data, so the warning not to uninstall is not missing by mistake.
 */
export function hasKeptFlutterData(
  folders: () => Directory[] = flutterFolders
): boolean {
  try {
    return folders().some((folder) => {
      if (!folder.exists) return false;
      return folder
        .list()
        .some(
          (entry) =>
            isBox(entry) ||
            (entry instanceof Directory && entry.list().some(isBox))
        );
    });
  } catch {
    return true;
  }
}
