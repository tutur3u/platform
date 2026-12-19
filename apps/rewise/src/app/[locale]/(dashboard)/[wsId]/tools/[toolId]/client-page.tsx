import { ChevronLeft } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@tuturuuu/ui/card';
import { Separator } from '@tuturuuu/ui/separator';
import Link from '@tuturuuu/start-bridge/next/link';
import { notFound } from '@tuturuuu/start-bridge/next/navigation';
import { getTranslations } from 'next-intl/server';
import { getRewiseWorkspacePath } from '@/lib/workspace-routes';
import { requireRewiseWorkspace } from '../../helper';
import { tools } from '../data';
import { ToolForm } from './tool-form';

export default async function ClientPage({
  params,
}: {
  params: Promise<{ toolId: string; wsId: string }>;
}) {
  const { toolId, wsId: workspaceSlug } = await params;
  const { wsId } = await requireRewiseWorkspace(workspaceSlug);
  const t = await getTranslations();
  const tool = tools.find((tool) => tool.id === toolId);
  if (!tool) notFound();

  return (
    <div className="container mx-auto space-y-4 py-8">
      <Button
        variant="ghost"
        size="sm"
        asChild
        className="flex items-center gap-2"
      >
        <Link href={getRewiseWorkspacePath(workspaceSlug, 'tools')}>
          <ChevronLeft className="h-4 w-4" />
          {t('common.back')}
        </Link>
      </Button>

      <Card>
        <CardHeader>
          <CardTitle className="text-3xl">{tool.name}</CardTitle>
          <p className="mt-2 text-muted-foreground">{tool.description}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {tool.tags.map((tag) => (
              <Badge key={tag} variant="secondary">
                {tag}
              </Badge>
            ))}
          </div>
        </CardHeader>
        <Separator className="mb-4" />
        <CardContent>
          <ToolForm tool={tool} workspaceSlug={workspaceSlug} wsId={wsId} />
        </CardContent>
      </Card>
    </div>
  );
}
