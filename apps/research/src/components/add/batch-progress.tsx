import { useQuery } from '@tanstack/react-query';
import { Check, FileQuestion, FileText } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Card } from '@tuturuuu/ui/card';
import { Progress } from '@tuturuuu/ui/progress';
import { LoadingRegion, SkeletonListRow } from '@tuturuuu/ui/skeleton';
import { useCopy } from '../../i18n';
import { researchKeys, useResearchPorts } from '../../lib/ports/provider';
import type { IngestFileStatus } from '../../lib/ports/types';
import { formatSize } from './format-size';

/** How often live progress refreshes while a batch is still uploading. */
export const PROGRESS_POLL_MS = 500;

/** Live progress for one batch; polling stops once every file is added. */
export function BatchProgress({
  projectId,
  batchId,
}: {
  projectId: string;
  batchId: string;
}) {
  const { m, f } = useCopy();
  const copy = m.add.progress;
  const ports = useResearchPorts();
  const status = useQuery({
    queryKey: researchKeys.ingest(projectId, batchId),
    queryFn: () => ports.ingest.status({ projectId, batchId }),
    refetchInterval: (query) =>
      query.state.data?.complete || query.state.status === 'error'
        ? false
        : PROGRESS_POLL_MS,
    staleTime: 0,
  });

  if (status.isPending)
    return (
      <div aria-busy>
        <LoadingRegion srLabel={copy.loading}>
          <SkeletonListRow />
        </LoadingRegion>
      </div>
    );
  if (status.isError)
    return <p className="m-0 text-destructive text-sm">{copy.error}</p>;
  const batch = status.data;
  return (
    <Card className="flex flex-col gap-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 font-semibold text-base tracking-tight">
          {batch.complete ? copy.title_done : copy.title}
        </h2>
        <p className="m-0 text-muted-foreground text-sm tabular-nums">
          {f(copy.count, { done: batch.done, total: batch.total })}
        </p>
      </div>
      <ul className="m-0 flex list-none flex-col divide-y p-0">
        {batch.files.map((file) => (
          <FileRow key={file.id} file={file} />
        ))}
      </ul>
    </Card>
  );
}

function FileRow({ file }: { file: IngestFileStatus }) {
  const { m, f, locale } = useCopy();
  const copy = m.add.progress;
  const Icon = file.flagged ? FileQuestion : FileText;
  return (
    <li
      className="flex flex-wrap items-center gap-x-2.5 gap-y-1 py-2"
      data-state={file.state}
    >
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="m-0 truncate font-medium text-sm">{file.name}</p>
        <p className="m-0 text-muted-foreground text-xs">
          {formatSize(locale, file.size)} · {m.add.kinds[file.kind]}
        </p>
      </div>
      {file.flagged ? <Badge variant="warning">{copy.flagged}</Badge> : null}
      {file.state === 'added' ? (
        <Badge variant="success">
          <Check aria-hidden />
          {copy.added}
        </Badge>
      ) : file.state === 'uploading' ? (
        <div className="flex w-32 items-center gap-2">
          <Progress
            value={file.percent}
            aria-label={f(copy.file_progress, { name: file.name })}
            className="flex-1"
          />
          <span className="text-muted-foreground text-xs tabular-nums">
            {f(copy.percent, { percent: file.percent })}
          </span>
        </div>
      ) : (
        <Badge variant="secondary">{copy.queued}</Badge>
      )}
    </li>
  );
}
