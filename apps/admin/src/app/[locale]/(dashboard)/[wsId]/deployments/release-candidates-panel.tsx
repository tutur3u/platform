import { getTranslations } from 'next-intl/server';
import type {
  CiFence,
  ReleasePinBundle,
} from '@/lib/infrastructure/release-pin-bundle';
import { ReleasePinCard } from './release-pin-card';

export async function ReleaseCandidatesPanel({
  available,
  fence,
  bundles,
}: {
  available: boolean;
  fence: CiFence;
  bundles: ReleasePinBundle[];
}) {
  const t = await getTranslations('deployments.release_candidates');
  return (
    <section aria-labelledby="release-candidates" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="release-candidates"
          className="font-semibold text-base tracking-tight"
        >
          {t('title')}
        </h2>
        <p className="text-muted-foreground text-xs">
          {t('fence.label')}: {fenceText(fence, t)}
        </p>
      </div>
      <div className="divide-y rounded-lg border bg-card">
        {!available ? (
          <p className="px-4 py-3 text-muted-foreground text-sm">
            {t('unavailable')}
          </p>
        ) : bundles.length === 0 ? (
          <div className="space-y-1 px-4 py-3 text-sm">
            <p className="text-muted-foreground">{t('empty')}</p>
            <code className="select-all break-all text-xs">
              gh workflow run release-candidate.yaml -f sha=&lt;sha&gt;
            </code>
          </div>
        ) : (
          bundles.map((bundle) => (
            <ReleasePinCard key={bundle.sha} bundle={bundle} />
          ))
        )}
      </div>
    </section>
  );
}

function fenceText(
  fence: CiFence,
  t: Awaited<ReturnType<typeof getTranslations>>
) {
  switch (fence.kind) {
    case 'unconfigured':
      return t('fence.unconfigured');
    case 'unavailable':
      return t('fence.unavailable', { code: fence.code });
    case 'running':
      return t('fence.running');
    case 'stopped':
      return fence.reason
        ? t('fence.stopped_reason', { reason: fence.reason })
        : t('fence.stopped');
    default: {
      const unreachable: never = fence;
      return unreachable;
    }
  }
}
