import {
  fill,
  formatDuration,
  formatNumber,
} from '@tuturuuu/roadmap-core/components/insights/format.ts';
import type {
  Lang,
  Messages,
} from '@tuturuuu/roadmap-core/components/shared.tsx';
import { APP_NAMES } from '@tuturuuu/roadmap-core/live/host-probe.ts';
import { REPO_URL } from '@tuturuuu/roadmap-core/live/model.ts';
import type {
  AppTechStack,
  AssessedAppStack,
  StackDisagreementKind,
  TechStack,
} from '@tuturuuu/roadmap-core/tech-stack.ts';
import { Badge } from '@tuturuuu/ui/badge';

const STATUS_VARIANT = {
  cutOver: 'success',
  candidate: 'warning',
  held: 'secondary',
  paused: 'outline',
  outside: 'outline',
} satisfies Record<
  AppTechStack['status'],
  'success' | 'warning' | 'secondary' | 'outline'
>;

/** One line: framework, bundler, hosting and deploy CLI. */
export function stackLine(
  copy: Messages['techStack'],
  stack: Omit<TechStack, 'url'>
) {
  const bundler =
    stack.bundler === 'next'
      ? copy.nextBundler
      : stack.bundler === 'other'
        ? copy.unspecified
        : copy.stack[stack.bundler];
  return [
    copy.stack[stack.framework],
    bundler,
    stack.hosting ? copy.stack[stack.hosting] : copy.unspecified,
    stack.deployCli ? copy.stack[stack.deployCli] : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function disagreementLabel(
  kind: StackDisagreementKind,
  row: AssessedAppStack,
  t: Messages,
  lang: Lang
): string {
  const copy = t.techStack;
  if (kind === 'commit_lag_over_24h') {
    const lagMs =
      row.live.kind === 'live_verified'
        ? (row.live.lagMs ?? 86_400_000)
        : 86_400_000;
    const age = formatDuration(lagMs, t, lang);
    return fill(copy.disagreement.commit_lag_over_24h, { age });
  }
  if (kind === 'config_cutover_target_broken') {
    const status =
      row.live.kind === 'live_verified' ? row.live.targetStatus : null;
    if (status !== null) {
      return fill(copy.disagreement.config_cutover_target_status, {
        status: String(status),
      });
    }
    return copy.disagreement.config_cutover_target_broken;
  }
  return copy.disagreement[kind];
}

function livePlatformLabel(
  live: Extract<AssessedAppStack['live'], { kind: 'live_verified' }>,
  copy: Messages['techStack']
) {
  if (live.platform === 'workers' && live.gatewayFamily) {
    return copy.livePlatform.gatewayOpenNext;
  }
  return copy.livePlatform[live.platform];
}

/** One app row comparing checked-in config against live serving state. */
export function PulseTechStackRow({
  row,
  t,
  lang,
}: {
  row: AssessedAppStack;
  t: Messages;
  lang: Lang;
}) {
  const copy = t.techStack;
  const { id, status, current, targetUrl, servedByWorker } = row.app;
  const { live, disagreements } = row;
  const routeText = (targetUrl ?? current.url)?.replace(/^https:\/\//, '');
  const servedByLabel = servedByWorker
    ? fill(copy.servedBy, { worker: servedByWorker })
    : null;

  return (
    <li className="grid gap-x-4 gap-y-2 px-4 py-3 text-sm md:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_minmax(0,1.25fr)] md:items-start">
      <div className="grid min-w-0 gap-0.5">
        <div className="flex min-w-0 items-center justify-between gap-2 md:justify-start">
          <span className="truncate font-medium">{APP_NAMES[id] ?? id}</span>
          <Badge variant={STATUS_VARIANT[status]} size="sm">
            {copy.status[status]}
          </Badge>
        </div>
        {routeText && (
          <span className="wrap-anywhere text-muted-foreground text-xs">
            {routeText}
          </span>
        )}
      </div>

      <div className="grid gap-0.5">
        <span className="text-muted-foreground text-xs">{copy.current}</span>
        <span>{stackLine(copy, current)}</span>
      </div>

      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground text-xs md:sr-only">
            {copy.live}
          </span>
          {live.kind === 'live_verified' ? (
            <>
              <Badge variant="success" size="sm">
                {copy.liveVerified}
              </Badge>
              <Badge
                variant={live.platform === 'vercel' ? 'warning' : 'outline'}
                size="sm"
              >
                {livePlatformLabel(live, copy)}
                {live.endpoint === 'origin' ? ` (${copy.subdomainOnly})` : ''}
              </Badge>
              {live.mixedFamilies && (
                <Badge variant="warning" size="sm">
                  {copy.mixedFamilies}
                </Badge>
              )}
              {servedByLabel && (
                <Badge variant="outline" size="sm">
                  {servedByLabel}
                </Badge>
              )}
            </>
          ) : live.kind === 'unreachable' ? (
            <>
              <Badge variant="secondary" size="sm">
                {copy.configOnly}
              </Badge>
              <Badge variant="outline" size="sm">
                {servedByLabel ?? copy.livePlatform.unreachable}
              </Badge>
            </>
          ) : (
            <>
              <Badge variant="secondary" size="sm">
                {copy.configOnly}
              </Badge>
              {servedByLabel && (
                <Badge variant="outline" size="sm">
                  {servedByLabel}
                </Badge>
              )}
            </>
          )}
        </div>

        {live.kind === 'live_verified' && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs">
            {live.commit ? (
              <a
                className="font-mono text-foreground underline-offset-4 hover:underline"
                href={`${REPO_URL}/commit/${live.commit}`}
              >
                <code>{live.commit.slice(0, 7)}</code>
              </a>
            ) : (
              <span>{copy.commitUnverified}</span>
            )}
            {live.commit &&
              !live.behindMain &&
              !live.mixedFamilies &&
              live.behindBy === 0 && <span>· {copy.upToDate}</span>}
            {live.behindBy !== null && live.behindBy > 0 && (
              <span>
                ·{' '}
                {fill(copy.behindCommits, {
                  count: formatNumber(live.behindBy, lang),
                })}
              </span>
            )}
            {live.lagMs !== null && live.lagMs > 0 && (
              <span>
                ·{' '}
                {fill(copy.behindDuration, {
                  age: formatDuration(live.lagMs, t, lang),
                })}
              </span>
            )}
            {live.mixedFamilies && live.laggingFamilies.length > 0 && (
              <span>
                ·{' '}
                {fill(copy.familiesBehind, {
                  families: live.laggingFamilies
                    .map((fam) =>
                      fam.commit
                        ? `${fam.family} (${fam.commit.slice(0, 7)})`
                        : fill(copy.familyUnverified, { family: fam.family })
                    )
                    .join(', '),
                })}
              </span>
            )}
          </div>
        )}

        {disagreements.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {disagreements.map((kind) => (
              <Badge
                key={kind}
                variant={
                  kind === 'commit_lag_over_24h' ? 'warning' : 'destructive'
                }
                size="sm"
              >
                {disagreementLabel(kind, row, t, lang)}
              </Badge>
            ))}
          </div>
        )}
      </div>
    </li>
  );
}
