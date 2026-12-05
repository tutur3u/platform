import { createFileRoute, redirect } from '@tanstack/react-router';
import { RESEARCH_BASE } from '../../cloudflare/routing';
import { loadLandingWorkspace, signInRedirect } from '../lib/server-fns';

// `/research` opens the last-used workspace with Research on, else the first
// such workspace the visitor belongs to, else not-found.
export const Route = createFileRoute('/')({
  loader: async ({ context }) => {
    const result = await loadLandingWorkspace();
    if (result.kind === 'signed-out') signInRedirect(RESEARCH_BASE);
    throw redirect({
      to: '/$locale/$wsId',
      params: { locale: context.preferredLocale, wsId: result.wsId },
    });
  },
});
