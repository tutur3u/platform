import { createFileRoute, redirect } from '@tanstack/react-router';
import { RESEARCH_BASE } from '../../../cloudflare/routing';
import { loadLandingWorkspace, signInRedirect } from '../../lib/server-fns';

export const Route = createFileRoute('/$locale/')({
  loader: async ({ params }) => {
    const result = await loadLandingWorkspace();
    if (result.kind === 'signed-out')
      signInRedirect(`${RESEARCH_BASE}/${params.locale}`);
    throw redirect({
      to: '/$locale/$wsId',
      params: { locale: params.locale, wsId: result.wsId },
    });
  },
});
