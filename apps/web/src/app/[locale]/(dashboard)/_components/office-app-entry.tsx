import {
  Building2,
  ChevronRight,
  FileSpreadsheet,
  Presentation,
  User,
} from '@tuturuuu/icons';
import { Empty } from '@tuturuuu/ui/empty';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import {
  getCurrentUser,
  getUserDefaultWorkspace,
} from '@tuturuuu/utils/user-helper';
import { getWorkspaces } from '@tuturuuu/utils/workspace-helper';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import {
  OFFICE_APP_FLAGS,
  type OfficeApp,
  officeAppLoginTarget,
  resolveOfficeAppEntry,
} from '@/lib/office-app-entry';

const ICONS = { slides: Presentation, sheets: FileSpreadsheet } as const;

// Until each satellite is mounted, use Web's workspace editor. Only the
// member's own workspaces are considered; the destination still checks
// membership and its workspace feature flag before reading any files.
export async function OfficeAppEntry({
  app,
  params,
}: {
  app: OfficeApp;
  params: Promise<{ locale: string }>;
}) {
  await connection();
  const { locale } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(officeAppLoginTarget(app, locale));

  const [defaultWorkspace, workspaces] = await Promise.all([
    getUserDefaultWorkspace(),
    getWorkspaces(),
  ]);
  const entry = await resolveOfficeAppEntry({
    app,
    locale,
    defaultWorkspace,
    workspaces,
    isEnabled: (wsId) => getFeatureFlag(wsId, OFFICE_APP_FLAGS[app]),
  });
  if (entry.kind === 'open') redirect(entry.href);

  const t = await getTranslations('office-app-entry');
  const appName = t(`app.${app}`);
  const Icon = ICONS[app];

  return (
    <main className="mx-auto flex min-h-[60vh] w-full max-w-lg flex-col justify-center gap-6 px-4 py-12">
      {entry.kind === 'unavailable' ? (
        <Empty
          icon={Icon}
          title={t('unavailable_title', { app: appName })}
          description={t('unavailable_description', { app: appName })}
          headingLevel={2}
        />
      ) : (
        <>
          <div className="flex flex-col items-center gap-2 text-center">
            <Icon className="size-8 text-muted-foreground" aria-hidden />
            <h1 className="font-semibold text-2xl">
              {t('choose_title', { app: appName })}
            </h1>
            <p className="text-muted-foreground text-sm">
              {t('choose_description', { app: appName })}
            </p>
          </div>
          <ul className="divide-y rounded-lg border">
            {entry.workspaces.map((workspace) => {
              const WorkspaceIcon = workspace.personal ? User : Building2;
              return (
                <li key={workspace.id}>
                  <Link
                    href={workspace.href}
                    prefetch={false}
                    className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                  >
                    <WorkspaceIcon
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {workspace.personal
                        ? t('personal_workspace')
                        : (workspace.name ?? t('untitled_workspace'))}
                    </span>
                    <ChevronRight
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </main>
  );
}
