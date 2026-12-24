import { contextBridge, ipcRenderer, webUtils } from 'electron';

if (process.isMainFrame) {
  if (location.protocol === 'data:') {
    // The page the app writes while Lumen is not there. It has no script.
    addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('button'))
        ipcRenderer.send('lumen:again');
    });
  } else {
    // Lumen's page takes this for an app that has its own updates and no
    // microphone: it hides Dictate and Talk, and says which text is not saved.
    // The part of its settings that would use the rest is hidden.
    const never = () => new Promise<never>(() => {});
    contextBridge.exposeInMainWorld('lumenDesktop', {
      onStatus: () => () => {},
      getStatus: never,
      check: never,
      automatic: never,
      install: async () => false,
      seen: never,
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
