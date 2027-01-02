type Asked = { thumbnailSize?: { width: number; height: number } };

/** How macOS answers. A test can let it be late, or say nothing at all. */
export const capture = {
  answer: (): Promise<void> => Promise.resolve(),
};

const pictures = () => {
  const thumbnail = { isEmpty: () => false, toJPEG: () => Buffer.from('x') };
  return ['window:999:0', 'screen:1:0', 'window:7:0'].map((id) => ({
    id,
    name: id,
    display_id: '',
    thumbnail,
    appIcon: null,
  }));
};
const open = new Map<string, Promise<ReturnType<typeof pictures>>>();

/**
 * Two windows and a screen, the first of them the panel itself. As in Electron,
 * a question that is the same as an unfinished one gets the answer of that one.
 */
export const desktopCapturer = {
  getSources(asked: Asked = {}) {
    const key = JSON.stringify(asked);
    const before = open.get(key);
    if (before) return before;
    const answer = capture
      .answer()
      .then(pictures)
      .finally(() => open.delete(key));
    open.set(key, answer);
    return answer;
  },
};
