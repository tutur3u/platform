import React, { useEffect, useRef, useState } from 'react';
import { readFinishedTasks } from '../../data/finished-tasks-api';
import type { WorkspaceAccess } from '../../data/workspace-access';
import {
  type RequestFailure,
  requestFailureOf,
  WorkspaceRequests,
} from '../../data/workspace-requests';
import { getMessages, type Locale } from '../../l10n';
import type { Workspace } from '../../logic/workspace';
import { withLastLoaded } from '../lastLoaded';
import { readProblem } from '../requestMessages';
import { DayBars } from './DayBars';
import { finishedSince, finishedWeek } from './finishedWeek';
import { HomeCard, type HomeCardState } from './HomeCard';
import { useCardReload } from './useCardReload';

interface Read {
  readonly times: readonly number[] | null;
  readonly isPart: boolean;
  readonly loadedAt: number | null;
  readonly failure: RequestFailure | null;
}
const NOTHING: Read = {
  times: null,
  isPart: false,
  loadedAt: null,
  failure: null,
};

/** Reads by itself, so that a Home without this card asks for nothing. */
export function FinishedCard({
  api,
  workspace,
  locale,
  pulls,
  turn,
  onOpen,
}: {
  readonly api: WorkspaceAccess;
  readonly workspace: Workspace;
  readonly locale: Locale;
  /** Another number each time the person pulls Home down. */
  readonly pulls: number;
  readonly turn: number;
  readonly onOpen: () => void;
}) {
  const m = getMessages(locale);
  const [requests] = useState(
    () => new WorkspaceRequests({ ...api, base: api.tasksBase })
  );
  const [read, setRead] = useState(NOTHING);

  const { refresh } = useCardReload(async () => {
    const { signal } = api;
    try {
      const { times, isPart } = await readFinishedTasks(
        requests,
        workspace,
        finishedSince(new Date()),
        signal
      );
      if (signal.aborted) return;
      setRead({ times, isPart, loadedAt: Date.now(), failure: null });
    } catch (error) {
      const failure = requestFailureOf(error, signal);
      if (failure === 'stopped') return;
      // What the person may no longer read does not stay on the screen.
      setRead((last) => ({
        ...(failure === 'forbidden' ? NOTHING : last),
        failure,
      }));
      if (failure === 'signInAgain') api.sessionEnded();
    }
  }, turn);

  const pulled = useRef(pulls);
  useEffect(() => {
    if (pulled.current === pulls) return;
    pulled.current = pulls;
    refresh();
  }, [pulls, refresh]);

  const { times, isPart, loadedAt, failure } = read;
  const week =
    times && !isPart ? finishedWeek(times, new Date(), locale) : null;
  const problem =
    failure !== null
      ? withLastLoaded(
          readProblem(failure, locale),
          week ? loadedAt : null,
          locale
        )
      : isPart
        ? m.homeTooMany
        : null;
  const state: HomeCardState = {
    // Without bars, a problem never looks like a week without finished tasks.
    status: week ? 'ready' : problem ? 'problem' : times ? 'ready' : 'loading',
    rows: [],
    problem,
  };
  return (
    <HomeCard
      state={state}
      name={m.homeCardsFinished}
      empty={m.homeFinishedEmpty}
      locale={locale}
      testID="home-tasks-week"
      onOpen={onOpen}
      onRetry={refresh}
    >
      {week ? (
        <DayBars
          state={week}
          name={m.homeCardsFinished}
          testID="home-tasks-week"
          onOpen={onOpen}
        />
      ) : null}
    </HomeCard>
  );
}
