import { Search } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionBlock,
} from '@tuturuuu/ui/custom/settings-section';
import { Empty } from '@tuturuuu/ui/empty';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { cn } from '@tuturuuu/utils/format';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { WorkspaceOption } from '@/lib/ai-credit-grants/server';

export async function WorkspaceSearch({
  query,
  results,
  selectedId,
}: {
  query: string;
  results: WorkspaceOption[];
  selectedId: string | null;
}) {
  const t = await getTranslations('ai-credit-grants');

  return (
    <SettingsSection title={t('search_title')}>
      <SettingsSectionBlock>
        <form
          method="get"
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
        >
          <div className="flex-1 space-y-2">
            <Label htmlFor="ai-credit-grant-search">{t('search_label')}</Label>
            <Input
              id="ai-credit-grant-search"
              name="q"
              defaultValue={query}
              maxLength={100}
              placeholder={t('search_placeholder')}
              autoComplete="off"
            />
          </div>
          <Button type="submit" variant="secondary">
            <Search className="size-4" />
            {t('search_submit')}
          </Button>
        </form>
      </SettingsSectionBlock>
      {query &&
        (results.length === 0 ? (
          <Empty compact icon={Search} title={t('search_empty')} />
        ) : (
          <ul className="divide-y divide-border">
            {results.map((workspace) => (
              <li key={workspace.id}>
                <Link
                  href={`?${new URLSearchParams({ q: query, ws: workspace.id })}`}
                  aria-current={
                    workspace.id === selectedId ? 'true' : undefined
                  }
                  className={cn(
                    'flex items-center justify-between gap-3 px-4 py-3 text-sm transition-colors hover:bg-muted/50 md:px-5',
                    workspace.id === selectedId && 'bg-muted/60'
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {workspace.name ?? workspace.id}
                    </span>
                    <span className="block truncate text-muted-foreground text-xs">
                      {workspace.handle ?? workspace.id}
                    </span>
                  </span>
                  {workspace.id === ROOT_WORKSPACE_ID ? (
                    <Badge variant="secondary">{t('root_badge')}</Badge>
                  ) : workspace.personal ? (
                    <Badge variant="outline">{t('personal_badge')}</Badge>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </SettingsSection>
  );
}
