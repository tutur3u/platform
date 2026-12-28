import { Button } from '@tuturuuu/ui/button';
import type { DataQuestion } from '../../questions/types';
import { openBubble } from '../bubble';
import { newWindowChat } from '../window-chat';
import { QuestionReason, RemoveQuestion } from './data-questions';

export const inNewChat = (text: string) => { newWindowChat(); openBubble(`${text}\n`); };

/** Each is written into the box of a new chat, or where `onChoose` puts it. There it can still be changed before it is sent. */
export function QuestionButtons({ questions, onChoose = inNewChat }: { questions: DataQuestion[]; onChoose?: (text: string) => void }) {
  return <ul className="flex flex-wrap gap-2 pt-1">{questions.map((question) => <li key={question.id} className="relative max-w-full">
    <Button variant="outline" size="sm" data-sorbet-shape="keep" className="h-auto max-w-full flex-col items-start gap-0 whitespace-normal rounded-xl py-1.5 pe-10 text-left" onClick={() => onChoose(question.text)}>
      <span className="[overflow-wrap:anywhere]">{question.text}</span>
      <span className="font-normal text-muted-foreground text-xs [overflow-wrap:anywhere]"><QuestionReason question={question} /></span>
    </Button><RemoveQuestion question={question} className="end-1 top-1" /></li>)}</ul>;
}
