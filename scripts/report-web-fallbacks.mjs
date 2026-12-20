import { webFallbacks } from './web-route-fallbacks.ts';

const today = new Date().toISOString().slice(0, 10);
for (const record of webFallbacks) {
  if (record.removeAfter <= today)
    console.log(record.removeAfter, record.app, record.route);
}
