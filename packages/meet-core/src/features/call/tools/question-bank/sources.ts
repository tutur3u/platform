import { type ProjectedPoll } from '@tuturuuu/realtime/meet/room-polls';
import {
  type ArenaQuestionInput,
  arenaQuestionInputSchema,
  type ProjectedArenaTile,
} from '@tuturuuu/realtime/meet/room-quiz-arena';

export function bankChoice(
  prompt: string,
  options: { id: string; label: string }[],
  correctIds: string[],
  explanation?: string
) {
  if (correctIds.length !== 1) return;
  const result = arenaQuestionInputSchema.safeParse({
    type: 'single_choice',
    question: prompt,
    options: options.map(({ label }) => label),
    correctIndex: options.findIndex(({ id }) => id === correctIds[0]),
    explanation,
  });
  if (result.success) return result.data;
}

export function bankText(
  prompt: string,
  acceptedAnswers: string[],
  explanation?: string
) {
  const result = arenaQuestionInputSchema.safeParse({
    type: 'open_text',
    question: prompt,
    acceptedAnswers,
    explanation,
  });
  if (result.success) return result.data;
}

export function bankArenaTile({ question, reveal }: ProjectedArenaTile) {
  if (!question || !reveal) return;
  const explanation = reveal.explanation ?? undefined;
  if (question.type === 'single_choice')
    return bankChoice(
      question.question,
      question.options ?? [],
      reveal.correctOptionIds,
      explanation
    );
  return bankText(question.question, reveal.acceptedAnswers, explanation);
}

export function bankPoll(poll: ProjectedPoll): ArenaQuestionInput | undefined {
  if (poll.type === 'open_text')
    return bankText(poll.question, [], poll.quizMeta?.explanation);
  if (poll.type === 'short_answer' || poll.type === 'long_answer')
    return bankText(
      poll.question,
      poll.modelAnswer ? [poll.modelAnswer.slice(0, 120)] : [],
      poll.quizMeta?.explanation
    );
  if (poll.type === 'single_choice')
    return bankChoice(
      poll.question,
      poll.options,
      poll.quizMeta?.correctOptionIds ?? [],
      poll.quizMeta?.explanation
    );
}
