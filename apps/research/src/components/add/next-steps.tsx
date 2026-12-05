import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ShieldCheck } from '@tuturuuu/icons';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import { Badge } from '@tuturuuu/ui/badge';
import { Card } from '@tuturuuu/ui/card';
import { useCopy } from '../../i18n';
import { researchKeys, useResearchPorts } from '../../lib/ports/provider';
import { TASK_ROUTES } from '../../navigation';

type Params = { locale: string; wsId: string; projectId: string };

/**
 * Three sentences on what happens to the files, the hosts that may read
 * them, and one quiet alert for where the data stays.
 */
export function NextSteps({ params }: { params: Params }) {
  const { m, f, locale } = useCopy();
  const copy = m.add.next;
  const ports = useResearchPorts();
  const boundary = useQuery({
    queryKey: researchKeys.boundary(params.projectId),
    queryFn: () => ports.policy.boundary({ projectId: params.projectId }),
  });
  const hosts = boundary.data?.hosts ?? [];
  const readers =
    hosts.length > 0
      ? f(copy.read_by, {
          hosts: new Intl.ListFormat(locale, { type: 'conjunction' }).format(
            hosts.map(({ host }) =>
              f(copy.hosted_by, { host: host.displayName })
            )
          ),
        })
      : copy.read_by_none;
  const steps = [
    { key: 'read', title: copy.read_title, detail: copy.read_detail },
    { key: 'extract', title: copy.extract_title, detail: copy.extract_detail },
    { key: 'ask', title: copy.ask_title, detail: copy.ask_detail },
  ] as const;

  return (
    <>
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="m-0 font-semibold text-base tracking-tight">
          {copy.title}
        </h2>
        <ol className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.key} className="flex flex-col gap-1">
              <Badge variant="secondary">
                {f(copy.step, { number: index + 1, title: step.title })}
              </Badge>
              <p className="m-0 text-muted-foreground text-sm">{step.detail}</p>
              {step.key === 'read' && boundary.isSuccess ? (
                <p className="m-0 text-muted-foreground text-sm">{readers}</p>
              ) : null}
            </li>
          ))}
        </ol>
      </Card>
      {boundary.isSuccess ? (
        <Alert variant="info">
          <ShieldCheck aria-hidden />
          <AlertTitle>{copy.boundary[boundary.data.dataBoundary]}</AlertTitle>
          <AlertDescription>
            <Link
              to={TASK_ROUTES.settings}
              params={params}
              className="underline underline-offset-4"
            >
              {copy.boundary_change}
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}
