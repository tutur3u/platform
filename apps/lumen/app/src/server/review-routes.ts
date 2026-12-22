import type { Store } from '../db/store';
import type { RelationshipStore } from '../db/relationships';
import { ReviewService } from '../review/service';
import type { Route } from './router';

export function reviewRoutes(store:Store, relationships:RelationshipStore):Route[] {
  const review = new ReviewService(store,relationships);
  return [
    {method:'GET',path:'/api/graph/review',handle:({query})=>review.report(query.get('collection') || undefined)},
    {method:'GET',path:'/api/graph/review/:key',handle:({params,query})=>review.compare(params.key!,query.get('collection') || undefined)},
    {method:'POST',path:'/api/graph/review',bodyLimit:16384,handle:({body,query})=>review.change(body,query.get('collection') || undefined)},
  ];
}
