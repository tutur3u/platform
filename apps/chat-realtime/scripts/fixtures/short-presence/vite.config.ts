import chat from '../../../vite.config.ts';

// Test servers can run at the same time, so each needs its own dependency cache.
export default {
  ...chat,
  cacheDir: '../../../node_modules/.vite-short-presence',
};
