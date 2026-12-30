import { LocalSection } from './engine-page';
import {
  type UseQueryOptions,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useI18n } from '../../i18n';
import { onClear } from '../../this-mac';
import { SettingsColumn } from './column';
import { LUMEN_KEY, readWords } from './lumen-calls';
import { type LumenChanging, useLumenChange } from './lumen-change';
import { NotLoaded } from './not-loaded';

/**
 * A page that shows what Lumen keeps. A failed read says why and never looks
 * like an empty list. What it shows is personal, so it stands in the page only
 * while the page is in sight, and goes when the app says to drop it.
 */
type LocalKind = 'projects' | 'datasets' | 'data' | 'history' | 'profile';
export function LumenPage<Value, Key extends readonly string[]>(props: {
  kind: LocalKind;
  query: UseQueryOptions<Value, Error, Value, Key>;
  line: (value: Value) => ReactNode;
  children: (value: Value, changing: LumenChanging) => ReactNode;
  actions?: (changing: LumenChanging) => ReactNode;
}) {
  return (
    <SettingsColumn>
      <LocalSection kind={props.kind}>
        <Values {...props} />
      </LocalSection>
    </SettingsColumn>
  );
}
function Values<Value, Key extends readonly string[]>({
  query,
  line,
  children,
  actions,
}: {
  query: UseQueryOptions<Value, Error, Value, Key>;
  line: (value: Value) => ReactNode;
  children: (value: Value, changing: LumenChanging) => ReactNode;
  /**
   * What can also be done while Lumen isn’t running, because it starts for that.
   * It keeps its place when the rest comes, and the keyboard stays there.
   */
  actions?: (changing: LumenChanging) => ReactNode;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  // Held here, above what a failed read takes away, so that what became of a
  // change is still said then. The sentence holds nothing personal.
  const changing = useLumenChange();
  const { setDone, setProblem, problem, done } = changing;
  // Once for each sentence: typing draws the page again and must not move it.
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (problem) said.current?.scrollIntoView?.({ block: 'nearest' });
  }, [problem]);
  const { data, error, isFetching, refetch } = useQuery(query);
  // A page behind another one keeps what it drew, so it draws none of it there.
  const [isHere, setIsHere] = useState(false);
  useLayoutEffect(() => {
    setIsHere(true);
    return () => {
      setIsHere(false);
      setDone(null);
      // A refusal means nothing without its form. That it isn't known whether
      // a change worked still does.
      setProblem((now) => (now?.endsWith('.unknown') ? now : null));
      // Behind another page nothing listens, so what was asked goes now, and
      // an answer that is still on its way is thrown away.
      client.removeQueries({ queryKey: query.queryKey });
    };
  }, [client, query.queryKey, setDone, setProblem]);
  // Before the first question is sent, so that no lock slips in between. A
  // reset also throws away the answer to a question that was asked before it.
  useLayoutEffect(
    () => onClear(() => void client.resetQueries({ queryKey: LUMEN_KEY })),
    [client]
  );
  const shown = error || !isHere ? undefined : data;
  const canAct = shown !== undefined || error?.message === 'not_running';
  return (
    <>
      {' '}
      {shown !== undefined && (
        <p className="px-4 text-muted-foreground text-sm md:px-5">{line(shown)}</p>
      )}
      {changing.problem && (
        <p ref={said} role="alert" className="text-destructive text-sm">
          {t(changing.problem)}
        </p>
      )}
      {done && (
        <p role="status" className="text-muted-foreground text-sm">
          {t(done)}
        </p>
      )}
      {isHere && canAct && actions?.(changing)}
      {shown !== undefined && children(shown, changing)}
      {shown === undefined && !error && (
        <p role="status" className="text-muted-foreground text-sm">
          {t('lumenRows.loading')}
        </p>
      )}
      <NotLoaded isAsking={isFetching} again={() => void refetch()}>
        {error && t(readWords(error.message))}
      </NotLoaded>
    </>
  );
}

/** The one row of a list that has nothing in it. */
export function Nothing({ children }: { children: ReactNode }) {
  return (
    <p className="px-4 py-3 text-muted-foreground text-sm md:px-5">
      {children}
    </p>
  );
}
