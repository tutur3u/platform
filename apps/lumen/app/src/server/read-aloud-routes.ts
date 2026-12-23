import { z } from 'zod';
import { LumenError } from '../errors';
import { READ_MAX } from '../voice/read-aloud';
import type { Speaker } from '../voice/speaker';
import type { Route } from './router';

const readSchema = z.object({ text: z.string().trim().min(1).max(READ_MAX), language: z.enum(['en', 'vi']), voice: z.string().max(100) });

/**
 * Reading aloud with the voices of this Mac. These routes hold no key and call no provider, so
 * what fails here can only fail: there is no other voice to fall back to. The text is neither
 * stored nor logged. They stay outside `withAudit`, which would add one event for each paragraph.
 */
export function readAloudRoutes(speaker: Speaker): Route[] {
  return [
    { method: 'GET', path: '/api/voice/read', handle: () => { speaker.prepare(); return { supported: speaker.supported }; } },
    { method: 'GET', path: '/api/voice/read/voices', handle: async () => ({ voices: await speaker.voices() }) },
    {
      method: 'POST', path: '/api/voice/read', bodyLimit: READ_MAX * 6 + 512,
      handle: async ({ body, signal }) => {
        const input = readSchema.safeParse(body);
        if (!input.success) throw new LumenError('invalid_request');
        const sound = await speaker.sound(input.data.text, input.data.language, input.data.voice, signal);
        return { audio: sound.toString('base64') };
      },
    },
  ];
}
