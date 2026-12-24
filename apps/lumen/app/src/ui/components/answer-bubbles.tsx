import { type ReactNode, type Ref, useContext, useMemo } from 'react';
import { answerParts } from '../lib/answer-parts';
import { type Artifacts, ArtifactContext } from './artifact-frame';

/**
 * The words of one answer in several bubbles, about one thought or section in each. It stays one answer: it is stored,
 * stopped, copied and tried again as a whole. `first` is the bubble that grows out of the typing dots.
 */
export function AnswerBubbles({ text, writing = false, className = '', first, all, typing, children, dots }: {
  text: string;
  /** More of it is coming, so its end is not settled. */
  writing?: boolean;
  className?: string;
  first?: Ref<HTMLDivElement>;
  all?: Ref<HTMLDivElement>;
  /** Nothing is written yet. */
  typing?: boolean;
  /** What stands in one bubble. */
  children: (text: string, last: boolean) => ReactNode;
  /** Behind the last words. */
  dots?: ReactNode;
}) {
  const parts = useMemo(() => answerParts(text, writing), [text, writing]);
  return (
    <div className="chat-parts" ref={all}>
      {parts.map((part, index) => {
        const last = index === parts.length - 1;
        return (
          <div key={index} ref={index ? undefined : first} className={`chat-bubble chat-bubble-theirs${className}`} data-part={parts.length > 1 ? index : undefined} data-typing={typing || undefined}>
            <Placed at={part.start}>{children(part.text, last)}</Placed>
            {last && dots}
          </div>
        );
      })}
    </div>
  );
}

/** A table or diagram is remembered by its place in the whole answer, not in its bubble. */
function Placed({ at, children }: { at: number; children: ReactNode }) {
  const around = useContext(ArtifactContext);
  const here = useMemo<Artifacts | null>(() => around && { ...around, at }, [around, at]);
  return <ArtifactContext value={here}>{children}</ArtifactContext>;
}

/** What stands in that bubble, as it was written. All of the answer where it has only one. */
export function partOf(answer: string, bubble: Element) {
  const index = bubble.getAttribute('data-part');
  return index === null ? answer : answerParts(answer)[Number(index)]?.text ?? answer;
}
