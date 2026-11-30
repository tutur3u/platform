import {
  OpsSection,
  StatusPill,
  opsToneClasses,
} from '@tuturuuu/ui/custom/ops';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import { cn } from '@tuturuuu/utils/format';
import type {
  ProductionStatusSnapshot,
  ProjectStatus,
} from '@/lib/production-status/aggregate';
import { ageSince, formatAge, formatUtcTime } from '@/lib/fleet/format';
import { DEPLOY_PATHS } from '@/lib/production-status/deploy-paths';
import type { ProjectGroup } from '@/lib/production-status/projects';
import {
  commitUrl,
  compareUrl,
  daysTone,
  projectChip,
  shortSha,
  sortBySeverity,
} from '@/lib/production-status/view';

import type { ProductionTranslator as Translator } from './production-summary';

const GROUPS: ProjectGroup[] = ['web', 'satellite', 'external'];

interface Props {
  locale: string;
  snapshot: ProductionStatusSnapshot;
  t: Translator;
}

export function ProductionProjects({ locale, snapshot, t }: Props) {
  const now = new Date(snapshot.generatedAt);

  return (
    <div className="space-y-4">
      {GROUPS.map((group) => {
        const projects = sortBySeverity(
          snapshot.projects.filter((project) => project.group === group)
        );
        if (projects.length === 0) return null;
        return (
          <OpsSection
            count={projects.length}
            flush
            id={`production-${group}`}
            key={group}
            title={t(`groups.${group}`)}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('columns.project')}</TableHead>
                  <TableHead>{t('columns.status')}</TableHead>
                  <TableHead className="hidden lg:table-cell">
                    {t('columns.path')}
                  </TableHead>
                  <TableHead className="hidden md:table-cell">
                    {t('columns.commit')}
                  </TableHead>
                  <TableHead className="hidden md:table-cell">
                    {t('columns.deployed')}
                  </TableHead>
                  <TableHead className="text-right">
                    {t('columns.drift')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {projects.map((project) => (
                  <ProjectRow
                    key={project.id}
                    locale={locale}
                    mainSha={snapshot.main?.sha ?? null}
                    now={now}
                    project={project}
                    t={t}
                  />
                ))}
              </TableBody>
            </Table>
          </OpsSection>
        );
      })}
    </div>
  );
}

function ProjectRow({
  locale,
  mainSha,
  now,
  project,
  t,
}: {
  locale: string;
  mainSha: string | null;
  now: Date;
  project: ProjectStatus;
  t: Translator;
}) {
  const chip = projectChip(project);
  const deployPath = DEPLOY_PATHS[project.id];
  const pathLabel = deployPath ? (
    <span
      title={
        deployPath.reason ? t(`path_reason.${deployPath.reason}`) : undefined
      }
    >
      {t(`path.${deployPath.category}`)}
      {deployPath.reason ? (
        <span className="text-muted-foreground">
          {' · '}
          {t(`path_reason.${deployPath.reason}`)}
        </span>
      ) : null}
    </span>
  ) : null;
  const live = project.probe.state === 'live' ? project.probe : null;
  const age = live?.builtAt
    ? formatAge(ageSince(live.builtAt, now), locale)
    : null;
  const commit = live ? (
    <a
      className="font-mono text-xs underline-offset-4 hover:underline"
      href={commitUrl(live.sha)}
      rel="noreferrer"
      target="_blank"
    >
      {shortSha(live.sha)}
    </a>
  ) : (
    <span className="text-muted-foreground text-xs">—</span>
  );

  return (
    <TableRow>
      <TableCell className="max-w-48">
        {project.href ? (
          <a
            className="block truncate font-medium text-sm underline-offset-4 hover:underline"
            href={project.href}
            rel="noreferrer"
            target="_blank"
          >
            {project.name}
          </a>
        ) : (
          <span className="block truncate font-medium text-sm">
            {project.name}
          </span>
        )}
        <div className="flex items-center gap-2 text-muted-foreground text-xs md:hidden">
          {commit}
          {age ? <span>{age}</span> : null}
        </div>
        {pathLabel ? (
          <div className="truncate text-muted-foreground text-xs lg:hidden">
            {pathLabel}
          </div>
        ) : null}
      </TableCell>
      <TableCell>
        <StatusPill tone={chip.tone}>{t(`state.${chip.key}`)}</StatusPill>
      </TableCell>
      <TableCell className="hidden max-w-56 lg:table-cell">
        <div className="truncate text-xs">
          {pathLabel ?? <span className="text-muted-foreground">—</span>}
        </div>
      </TableCell>
      <TableCell className="hidden md:table-cell">
        <div className="flex items-center gap-2">
          {commit}
          {live?.version ? (
            <span className="text-muted-foreground text-xs">
              v{live.version}
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell className="hidden md:table-cell">
        {live?.builtAt ? (
          <span className="text-xs" title={formatUtcTime(live.builtAt, locale)}>
            {age}
          </span>
        ) : (
          <span className="text-muted-foreground text-xs">—</span>
        )}
      </TableCell>
      <TableCell className="text-right">
        <DriftCell
          live={live?.sha ?? null}
          mainSha={mainSha}
          project={project}
          t={t}
        />
      </TableCell>
    </TableRow>
  );
}

function DriftCell({
  live,
  mainSha,
  project,
  t,
}: {
  live: string | null;
  mainSha: string | null;
  project: ProjectStatus;
  t: Translator;
}) {
  const { drift } = project;
  if (drift.kind === 'not_compared')
    return (
      <span className="text-muted-foreground text-xs">
        {t('drift.external')}
      </span>
    );
  if (drift.kind !== 'behind')
    return <span className="text-muted-foreground text-xs">—</span>;
  const tone = project.held ? 'neutral' : daysTone(drift.days);
  const days = drift.days === null ? null : t('days', { count: drift.days });
  const behind = t('drift.commits_behind', { count: drift.commits });
  return (
    <div className="flex flex-col items-end">
      {days ? (
        <span
          className={cn(
            'font-semibold text-sm tabular-nums',
            opsToneClasses[tone].text,
            tone === 'neutral' && 'text-foreground'
          )}
        >
          {days}
        </span>
      ) : null}
      {live && mainSha ? (
        <a
          className="text-muted-foreground text-xs underline-offset-4 hover:underline"
          href={compareUrl(live, mainSha)}
          rel="noreferrer"
          target="_blank"
        >
          {behind}
        </a>
      ) : (
        <span className="text-muted-foreground text-xs">{behind}</span>
      )}
    </div>
  );
}
