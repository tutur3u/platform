import { createFileRoute } from '@tanstack/react-router';
import { Lock, Settings } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { RESEARCH_BASE } from '../../../../../cloudflare/routing';
import { ResearchPage } from '../../../../components/shell/research-page';
import { useCopy } from '../../../../i18n';
import {
  loadProjectSettings,
  signInRedirect,
} from '../../../../lib/server-fns';

export const Route = createFileRoute('/$locale/$wsId/$projectId/settings')({
  loader: async ({ params }) => {
    const result = await loadProjectSettings({
      data: { wsId: params.wsId, projectId: params.projectId },
    });
    if (result.kind === 'signed-out')
      signInRedirect(
        `${RESEARCH_BASE}/${params.locale}/${params.wsId}/${params.projectId}/settings`
      );
    return { canManage: result.canManage };
  },
  component: SettingsPage,
});

function SettingsPage() {
  const { canManage } = Route.useLoaderData();
  const { m } = useCopy();
  const copy = m.settings;
  return (
    <ResearchPage title={copy.title} description={copy.description}>
      {canManage ? null : (
        <Alert>
          <Lock aria-hidden />
          <AlertDescription>{copy.read_only}</AlertDescription>
        </Alert>
      )}
      <Empty
        dashed
        headingLevel={2}
        icon={Settings}
        title={copy.empty_title}
        description={copy.empty_description}
        action={canManage ? <Button disabled>{copy.action}</Button> : undefined}
      />
    </ResearchPage>
  );
}
