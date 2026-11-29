import { Badge } from '@tuturuuu/ui/badge';
import { getTranslations } from 'next-intl/server';
import type { CandidateVerdict } from '@/lib/infrastructure/release-candidates';
import type {
  PinGateState,
  ReleasePinBundle,
} from '@/lib/infrastructure/release-pin-bundle';
import { ReleasePinControls } from './release-pin-controls';
import { ReleasePinWorkflows } from './release-pin-workflows';

const VERDICT: Record<
  CandidateVerdict,
  'success' | 'error' | 'warning' | 'secondary'
> = {
  green: 'success',
  red: 'error',
  pending: 'warning',
  unknown: 'secondary',
};
const GATE: Record<PinGateState, 'success' | 'error' | 'warning'> = {
  pass: 'success',
  block: 'error',
  pending: 'warning',
};
const REPO_URL = 'https://github.com/tutur3u/platform';

export async function ReleasePinCard({ bundle }: { bundle: ReleasePinBundle }) {
  const t = await getTranslations('deployments.release_candidates');
  const { summary } = bundle;
  const artifact = summary.artifact;
  return (
    <article aria-label={bundle.sha} className="space-y-3 px-4 py-4 md:px-5">
      <div className="flex flex-wrap items-center gap-3">
        <a
          href={`${REPO_URL}/commit/${bundle.sha}`}
          target="_blank"
          rel="noreferrer"
          className="break-all font-mono text-sm underline-offset-2 hover:underline"
        >
          {bundle.sha}
        </a>
        <Badge variant={VERDICT[summary.verdict]}>
          {t(`verdicts.${summary.verdict}`)}
        </Badge>
      </div>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-muted-foreground">{t('ref')}</dt>
        <dd className="break-all font-mono text-xs">{bundle.ref}</dd>
        {bundle.gates.map((gate) => (
          <div key={gate.id} className="contents">
            <dt className="text-muted-foreground">{t(`gates.${gate.id}`)}</dt>
            <dd className="flex flex-wrap items-center gap-2">
              <Badge variant={GATE[gate.state]}>
                {t(`gate_states.${gate.state}`)}
              </Badge>
              <span className="text-muted-foreground text-xs">
                {gate.id === 'required_ci'
                  ? t('counts', summary.counts)
                  : artifact.state === 'missing'
                    ? t('artifact.missing', { file: artifact.file })
                    : t(`artifact.${artifact.state}`, {
                        file: artifact.file,
                        run: artifact.runId,
                        attempt: artifact.attempt ?? 1,
                      })}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      <ReleasePinWorkflows bundle={bundle} />
      {bundle.controls && <ReleasePinControls controls={bundle.controls} />}
    </article>
  );
}
