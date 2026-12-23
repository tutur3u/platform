import { z } from 'zod';
import { LumenError } from '../errors';
import type { Autopilot } from '../mind/autopilot';
import type { ModelChoices } from '../models/choices';
import type { Route } from './router';

const datasets = z.array(z.string().min(1).max(100)).max(200);
const find = z.strictObject({ provider: z.string().min(1).max(100), model: z.string().min(1).max(200), collections: datasets.optional(),
  // `own` is a model picked for this run only.
  place: z.enum(['device', 'network', 'cloud']).optional(), own: z.literal(true).optional() }).refine(({ own, place }) => !own || place);

export function reviewRoutes({ review, finder }: Pick<Autopilot, 'review' | 'finder'>, choices: ModelChoices): Route[] {
  const only = (ids: string[] = []) => {
    const chosen = ids.filter(Boolean).slice(0,200);
    return chosen.length ? chosen : undefined;
  };
  return [
    {method:'GET',path:'/api/graph/review',handle:({query})=>review.report(undefined,only(query.getAll('collection')))},
    {method:'GET',path:'/api/graph/review/:key',handle:({params,query})=>review.compare(params.key!,query.get('collection') || undefined)},
    {method:'POST',path:'/api/graph/review',bodyLimit:32768,handle:({body,query})=>review.change(body,query.get('collection') || undefined)},
    // Which model would read how many records, and how a run is going.
    {method:'GET',path:'/api/graph/suggest',handle:({query})=>finder.status(only(query.getAll('collection')))},
    {method:'POST',path:'/api/graph/suggest',bodyLimit:32768,handle:async({body})=>{
      const input = find.safeParse(body);
      if (!input.success) throw new LumenError('invalid_request');
      const {collections,own,...shown} = input.data;
      const picked = own ? await choices.check({provider:shown.provider,model:shown.model,place:shown.place!}) : null;
      finder.start(shown,only(collections),picked);
      return finder.status(only(collections));
    }},
    {method:'DELETE',path:'/api/graph/suggest',handle:()=>{finder.cancel();return finder.status();}},
  ];
}
