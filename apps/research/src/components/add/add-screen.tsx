import { useMutation } from '@tanstack/react-query';
import { TriangleAlert } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useState } from 'react';
import { useCopy } from '../../i18n';
import { RESEARCH_CLI_COMMANDS } from '../../lib/cli-commands';
import { useResearchPorts } from '../../lib/ports/provider';
import type {
  IngestFile,
  SampleScenario,
  SampleSize,
} from '../../lib/ports/types';
import { ResearchPage } from '../shell/research-page';
import { BatchProgress } from './batch-progress';
import { CliHint } from './cli-hint';
import { DropZone } from './drop-zone';
import { NextSteps } from './next-steps';
import { SampleForm } from './sample-form';

type Params = { locale: string; wsId: string; projectId: string };
type Source = 'upload' | 'sample';

/** Batches shown at once; older ones stay in the project, not on screen. */
const VISIBLE_BATCHES = 3;

/** Add data: upload files of any type, or generate sample data. */
export function AddScreen({ params }: { params: Params }) {
  const { m, f } = useCopy();
  const copy = m.add;
  const ports = useResearchPorts();
  const { projectId } = params;
  const [source, setSource] = useState<Source>('upload');
  const [cliOpen, setCliOpen] = useState(false);
  const [scenario, setScenario] =
    useState<SampleScenario>('compliance-finance');
  const [size, setSize] = useState<SampleSize>('medium');
  const [tooMany, setTooMany] = useState(false);
  const [batches, setBatches] = useState<string[]>([]);
  const remember = ({ batchId }: { batchId: string }) =>
    setBatches((previous) => [batchId, ...previous].slice(0, VISIBLE_BATCHES));

  const upload = useMutation({
    mutationFn: (files: IngestFile[]) =>
      ports.ingest.start({ projectId, files }),
    onSuccess: remember,
  });
  const generate = useMutation({
    mutationFn: () =>
      ports.ingest.generateSample({ projectId, scenario, size }),
    onSuccess: remember,
  });

  const command =
    source === 'upload'
      ? RESEARCH_CLI_COMMANDS.ingest(projectId)
      : RESEARCH_CLI_COMMANDS.generate(scenario, size);
  // Each source shows only its own problem; switching tabs never carries one over.
  const problem =
    source === 'upload'
      ? tooMany
        ? f(copy.too_many, { max: ports.ingest.maxFilesPerBatch })
        : upload.isError
          ? copy.start_error
          : null
      : generate.isError
        ? copy.start_error
        : null;

  return (
    <ResearchPage
      eyebrow={ports.source === 'fixture' ? m.common.sample_data : undefined}
      title={copy.title}
      description={copy.description}
    >
      <ToggleGroup
        type="single"
        variant="segmented"
        value={source}
        aria-label={copy.source_label}
        className="sm:w-fit"
        onValueChange={(next) => {
          if (next === 'upload' || next === 'sample') setSource(next);
        }}
      >
        <ToggleGroupItem value="upload">{copy.sources.upload}</ToggleGroupItem>
        <ToggleGroupItem value="sample">{copy.sources.sample}</ToggleGroupItem>
      </ToggleGroup>
      {source === 'upload' ? (
        <DropZone
          disabled={upload.isPending}
          cliOpen={cliOpen}
          onToggleCli={() => setCliOpen((open) => !open)}
          onFiles={(files) => {
            const tooManyFiles = files.length > ports.ingest.maxFilesPerBatch;
            setTooMany(tooManyFiles);
            if (!tooManyFiles) upload.mutate(files);
          }}
        />
      ) : (
        <SampleForm
          scenario={scenario}
          size={size}
          pending={generate.isPending}
          onScenarioChange={setScenario}
          onSizeChange={setSize}
          onGenerate={() => generate.mutate()}
        />
      )}
      {cliOpen || tooMany || source === 'sample' ? (
        <CliHint command={command} />
      ) : null}
      {problem ? (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden />
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}
      {batches.map((batchId) => (
        <BatchProgress key={batchId} projectId={projectId} batchId={batchId} />
      ))}
      <NextSteps params={params} />
    </ResearchPage>
  );
}
