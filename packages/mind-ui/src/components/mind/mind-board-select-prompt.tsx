'use client';

import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { useMindHostAdapter } from '../../host-adapter';
import { buildMindWorkspaceHref } from '../../routes';

type MindBoardSelectPromptProps = {
  basePath?: string;
  mindPrefix?: string;
  workspaceSlug: string;
};

export function MindBoardSelectPrompt({
  basePath,
  mindPrefix,
  workspaceSlug,
}: MindBoardSelectPromptProps) {
  const t = useTranslations('mind');
  const adapter = useMindHostAdapter();
  const LinkComponent = adapter.Link;
  const href = buildMindWorkspaceHref({
    basePath: basePath ?? adapter.basePath,
    mindPrefix,
    workspaceSlug,
  });

  return (
    <div className="flex size-full flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="max-w-md text-muted-foreground text-sm">
        {t('emptyState.description')}
      </p>
      <Button asChild variant="outline">
        <LinkComponent href={href}>{t('emptyState.title')}</LinkComponent>
      </Button>
    </div>
  );
}
