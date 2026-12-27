import { contextBridge, ipcRenderer, webUtils } from 'electron';

if (process.isMainFrame) {
  if (location.protocol === 'data:') {
    // The page the app writes while Lumen is not there. It has no script.
    addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('button'))
        ipcRenderer.send('lumen:again');
    });
  } else {
    // The page stops asking its engine once it hears that the internet is gone.
    // The engine is on this computer, so the page never hears it.
    addEventListener(
      'offline',
      (event) => event.stopImmediatePropagation(),
      true
    );
    // Lumen's page takes this for an app that has its own updates, and says
    // which text is not saved. The part of its settings that would use the
    // rest is hidden.
    const never = () => new Promise<never>(() => {});
    contextBridge.exposeInMainWorld('lumenDesktop', {
      onStatus: () => () => {},
      getStatus: never,
      check: never,
      automatic: never,
      install: async () => false,
      seen: never,
    });
    // The page calls this when Dictate or Talk starts. The answer is false if
    // the app saw no press.
    if (process.argv.includes('--lumen-microphone'))
      contextBridge.exposeInMainWorld('lumenMicrophone', () =>
        ipcRenderer.invoke('lumen:microphone')
      );
    // The page takes these two together for a window of Lumen's own, where
    // Command-N is free for a new chat.
    if (process.argv.includes('--lumen-window'))
      contextBridge.exposeInMainWorld('lumenWindow', {
        opening: (value?: string) => ipcRenderer.invoke('lumen:opening', value),
        memory: () => ipcRenderer.invoke('lumen:memory'),
      });
    // Where a dropped folder lies. Only a file the person handed to this page
    // has a place; one that a script made gives an empty answer.
    contextBridge.exposeInMainWorld('lumenFiles', {
      path: (file: File) => {
        try {
          return webUtils.getPathForFile(file);
        } catch {
          return '';
        }
      },
    });
  }
}
