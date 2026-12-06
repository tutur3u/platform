import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SearchX, TriangleAlert } from '@tuturuuu/icons';
import { AskBox } from '@tuturuuu/research-ui';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Empty } from '@tuturuuu/ui/empty';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { useState } from 'react';
import { useCopy } from '../../i18n';
import { researchKeys, useResearchPorts } from '../../lib/ports/provider';
import type { ExploreAnswer } from '../../lib/ports/types';
import { ResearchPage } from '../shell/research-page';
import { AnswerCard } from './answer-card';
import { RelatedFindings } from './related-findings';

type Params = { locale: string; wsId: string; projectId: string };

/** Explore is ask-first: a question, a short answer, and its evidence. */
export function ExploreScreen({ params }: { params: Params }) {
  const { m, locale } = useCopy();
  const copy = m.explore;
  const ports = useResearchPorts();
  const queryClient = useQueryClient();
  const { projectId } = params;
  const [draft, setDraft] = useState('');
  const [question, setQuestion] = useState('');

  const suggestions = useQuery({
    queryKey: researchKeys.suggestions(projectId, locale),
    queryFn: () => ports.explore.suggestions({ projectId, locale }),
  });
  const answer = useQuery({
    queryKey: researchKeys.answer(projectId, locale, question),
    queryFn: () => ports.explore.ask({ projectId, question, locale }),
    enabled: question.length > 0,
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: researchKeys.all(projectId) });
  // Confirming a link is a review answer: the same sink, the same gold data.
  const confirm = useMutation({
    mutationFn: async (current: ExploreAnswer) => {
      for (const hop of current.hops.filter(
        (entry) => entry.status === 'likely'
      ))
        await ports.reviewAnswers.submit({
          projectId,
          target: { kind: 'edge', id: hop.edgeId },
          decision: { status: 'correct' },
        });
    },
    onSettled: refresh,
  });
  const save = useMutation({
    mutationFn: (answerId: string) =>
      ports.explore.save({ projectId, answerId }),
    onSettled: refresh,
  });

  const ask = (next: string) => {
    confirm.reset();
    save.reset();
    setQuestion(next.trim());
  };

  return (
    <ResearchPage
      eyebrow={ports.source === 'fixture' ? m.common.sample_data : undefined}
      title={copy.title}
      description={copy.description}
    >
      <AskBox
        value={draft}
        suggestions={suggestions.data ?? []}
        pending={answer.isFetching}
        labels={{
          input: copy.ask_label,
          placeholder: copy.ask_placeholder,
          submit: copy.ask_submit,
          suggestions: copy.try,
        }}
        onValueChange={setDraft}
        onAsk={ask}
      />
      {confirm.isError || save.isError ? (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden />
          <AlertDescription>{copy.action_error}</AlertDescription>
        </Alert>
      ) : null}
      {question.length === 0 ? null : answer.isPending ? (
        <div aria-busy>
          <LoadingRegion srLabel={copy.loading}>
            <div className="flex flex-col gap-3 rounded-xl border p-5">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-6 w-3/5" />
              <Skeleton className="h-32 w-full" />
            </div>
          </LoadingRegion>
        </div>
      ) : answer.data ? (
        <>
          {answer.isError ? (
            <Alert variant="destructive">
              <TriangleAlert aria-hidden />
              <AlertDescription>{copy.refresh_error}</AlertDescription>
            </Alert>
          ) : null}
          <AnswerCard
            answer={answer.data}
            params={params}
            confirming={confirm.isPending}
            saving={save.isPending}
            onConfirm={() => answer.data && confirm.mutate(answer.data)}
            onSave={() => answer.data && save.mutate(answer.data.id)}
          />
          <RelatedFindings key={answer.data.id} answer={answer.data} />
        </>
      ) : answer.isError ? (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden />
          <AlertDescription>{copy.load_error}</AlertDescription>
        </Alert>
      ) : (
        <Empty
          compact
          headingLevel={2}
          announce
          icon={SearchX}
          title={copy.no_answer_title}
          description={copy.no_answer_description}
        />
      )}
    </ResearchPage>
  );
}
