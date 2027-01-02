// "What's new" is written for the Mac app. These notes are about its way back
// to 1.0, and about App Lock, updating by itself and the password for an update,
// which the app has on a Mac only. Choose by id: words alone would also take
// harmless notes.
export const MAC_ONLY = [
  'v110-go-back',
  'lock-after-a-day',
  'app-lock-page',
  'update-password-again',
  'says-it-was-updated',
];

const MAC_STEPS =
  /\b(?:Mac|macOS|Finder|Dock|Keychain|Touch ID|Applications|System Settings|Launchpad|Spotlight)\b|⌘|thư mục Ứng dụng|Cài đặt hệ thống/u;

/** Whether a text, after `forThisComputer`, still tells about the Mac. */
export const namesMac = (text) => MAC_STEPS.test(text);

export const forThisComputer = (text) =>
  text
    .replaceAll('this Mac', 'this computer')
    .replaceAll('máy Mac này', 'máy tính này');

/**
 * `source` is the list that `make.mjs` writes: JSON after the first `= `.
 * A new note that names the Mac stops the work, because only a person can say
 * whether to leave it out or to write it in other words.
 */
export function withoutMacNotes(source) {
  const at = source.indexOf(' = [') + 3;
  const end = source.lastIndexOf('];') + 1;
  if (at < 3 || end <= at) throw new Error('Unknown form of the news');
  const all = JSON.parse(forThisComputer(source.slice(at, end)));
  const isLeft = ({ id }) => MAC_ONLY.includes(id);
  const kept = all.filter((one) => !isLeft(one));
  if (!kept.length) throw new Error('No news left');
  for (const { id, text } of kept)
    if (Object.values(text).some(namesMac))
      throw new Error(`This note names the Mac: ${id}`);
  return {
    source:
      source.slice(0, at) + JSON.stringify(kept, null, 2) + source.slice(end),
    left: all.filter(isLeft),
  };
}
