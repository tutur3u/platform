import type { ModelChoices } from '../models/choices';
import type { Route } from './router';

/** What a model picker shows. Asking for it loads no model and sends nothing to one. */
export const choiceRoutes = (choices: ModelChoices): Route[] => [
  { method: 'GET', path: '/api/models/choices', handle: () => choices.list() },
];
