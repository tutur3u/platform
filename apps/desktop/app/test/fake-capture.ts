/** Two windows and a screen, the first of them the panel itself. */
export const desktopCapturer = {
  getSources: async () => {
    const thumbnail = { isEmpty: () => false, toJPEG: () => Buffer.from('x') };
    return ['window:999:0', 'screen:1:0', 'window:7:0'].map((id) => ({
      id,
      name: id,
      display_id: '',
      thumbnail,
      appIcon: null,
    }));
  },
};
