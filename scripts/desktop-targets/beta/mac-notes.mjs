// "What's new" is written for the Mac app. A note about its channels, its way
// back to 1.0 or a place in macOS helps nobody on Windows or Linux.
const MAC =
  /\b(?:Mac|macOS|Finder|Dock|Keychain|Touch ID|Applications|System Settings|Launchpad|Spotlight|Stable|Nightly|Canary|temporary copy|1\.0)\b|⌘|thư mục Ứng dụng|bản sao tạm|Cài đặt hệ thống/u;

export const isAboutMac = (text) => MAC.test(text);

/**
 * `source` is the list that `make.mjs` writes: JSON after the first `= `. The
 * words "this Mac" are changed before, so what is left names the Mac itself.
 */
export function withoutMacNotes(source) {
  const at = source.indexOf(' = [') + 3;
  const end = source.lastIndexOf('];') + 1;
  if (at < 3 || end <= at) throw new Error('Unknown form of the news');
  const all = JSON.parse(source.slice(at, end));
  const isHere = ({ text }) => !Object.values(text).some(isAboutMac);
  const kept = all.filter(isHere);
  if (!kept.length) throw new Error('No news left');
  return {
    source:
      source.slice(0, at) + JSON.stringify(kept, null, 2) + source.slice(end),
    left: all.filter((one) => !isHere(one)),
  };
}
