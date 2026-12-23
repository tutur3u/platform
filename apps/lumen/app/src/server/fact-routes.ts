import type { Facts } from '../facts/service';
import type { Route } from './router';

export function factRoutes(facts: Facts): Route[] {
  return [
    { method: 'GET', path: '/api/records/:id/facts', handle: ({ params }) => facts.read(params.id!) },
    { method: 'POST', path: '/api/records/:id/facts', handle: ({ params, body }) => facts.add(params.id!, body) },
    { method: 'POST', path: '/api/facts/:id', handle: ({ params, body }) => facts.act(params.id!, body) },
    { method: 'POST', path: '/api/facts/:id/answer', handle: ({ params, body }) => facts.answer(params.id!, body) },
    { method: 'PUT', path: '/api/collections/:id/fact-check', handle: ({ params, body }) => facts.setCheckDays(params.id!, body.days) },
  ];
}
