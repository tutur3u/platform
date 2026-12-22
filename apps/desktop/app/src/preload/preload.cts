import { contextBridge } from 'electron';

/** Lets the web app recognise the desktop shell. It exposes no capability. */
contextBridge.exposeInMainWorld(
  'tuturuuuDesktop',
  Object.freeze({ channel: 'nightly', platform: process.platform })
);
