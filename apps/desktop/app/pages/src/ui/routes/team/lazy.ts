import { lazy } from 'react';

/** The screens for the team. They are no app, so no list of apps names them. */
export const TeamPage = lazy(() =>
  import('.').then((it) => ({ default: it.TeamPage }))
);
