import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isTeamScreen,
  type TeamAnswer,
  type TeamScreenId,
} from '../../../../../src/shared/team/screens';
import { call } from '../../this-mac';

/** What a screen knows. While it loads or fails, there is nothing of before. */
export type TeamView<Shown> = { state: 'loading' } | TeamAnswer<Shown>;

/** Asks for one screen. The app itself has the address, and checks the answer. */
async function askTeam<Shown>(
  screen: TeamScreenId,
  given: object
): Promise<TeamAnswer<Shown>> {
  const answer = await call(`team.${screen}`, given);
  return answer.ok ? (answer.value as TeamAnswer<Shown>) : { state: 'later' };
}

/**
 * What one screen shows. It is only in this component and in no cache, so it
 * is gone with the page. It asks when the page opens, and when `ask` is called.
 */
export function useTeam<Shown, Given extends object>(
  screen: TeamScreenId,
  first: Given
): { view: TeamView<Shown>; ask: (given: Given) => void } {
  const [view, setView] = useState<TeamView<Shown>>({ state: 'loading' });
  const turn = useRef(0);
  const start = useRef(first);
  const ask = useCallback(
    (given: Given) => {
      turn.current += 1;
      const mine = turn.current;
      setView({ state: 'loading' });
      void askTeam<Shown>(screen, given).then((answer) => {
        if (mine === turn.current) setView(answer);
      });
    },
    [screen]
  );
  useEffect(() => {
    ask(start.current);
    return () => {
      // What is still on its way comes too late.
      turn.current += 1;
    };
  }, [ask]);
  return { view, ask };
}

/** The screens that the server has allowed. It asks the app, not the server. */
export async function teamMenu(): Promise<TeamAnswer<TeamScreenId[]>> {
  const answer = await call('team.menu');
  const said = answer.ok
    ? (answer.value as TeamAnswer<readonly unknown[]>)
    : null;
  if (said?.state === 'no') return { state: 'no' };
  return said?.state === 'shown'
    ? { state: 'shown', value: said.value.filter(isTeamScreen) }
    : { state: 'later' };
}
