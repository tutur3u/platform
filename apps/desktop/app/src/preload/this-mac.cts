import { contextBridge, ipcRenderer } from 'electron';

// WebRTC follows neither the content policy nor the request filter, so it is
// gone before any script of the page runs. In a frame, nothing else happens.
contextBridge.executeInMainWorld({
  func: () => {
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection'])
      Reflect.deleteProperty(globalThis, name);
  },
});

/** A script alone may not fill the clipboard or restart the app. */
const AFTER_A_CLICK = new Set<unknown>(['copyText', 'restart']);

if (process.isMainFrame) {
  ipcRenderer.on('this-mac:draw', () =>
    requestAnimationFrame(() => ipcRenderer.send('this-mac:drawn'))
  );
  contextBridge.exposeInMainWorld('mac', {
    call: async (name: unknown, value: unknown) =>
      AFTER_A_CLICK.has(name) && !navigator.userActivation.isActive
        ? { ok: false, why: 'failed' }
        : ipcRenderer.invoke('this-mac:call', name, value),
    /** The app tells the page that something changed; the page then asks. */
    onChange: (run: () => void) => {
      ipcRenderer.on('this-mac:change', () => run());
    },
    /** The app asks before it closes or changes the planner. */
    onSave: (run: () => Promise<boolean>) => {
      ipcRenderer.on('this-mac:save', async () => {
        const saved = await run().catch(() => false);
        ipcRenderer.send('this-mac:saved', saved === true);
      });
    },
  });
}
