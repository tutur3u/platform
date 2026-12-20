import { createFileRoute, redirect } from '@tanstack/react-router';
import { RESEARCH_BASE } from '../../cloudflare/routing';
import { loadLandingWorkspace, signInRedirect } from '../lib/server-fns';

// Only verified root staff with Research enabled receive a workspace redirect.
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
