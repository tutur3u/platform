import type {DeploymentFeed} from '@tuturuuu/internal-api/infrastructure';

/** Apply only within one viewer and identical query. Keep the age and
 * cursors of the visible rows, and report the most recent provider state. */
export function retainFuller(previous: DeploymentFeed|undefined, next:DeploymentFeed):DeploymentFeed {
  if(!previous?.rows.length) return next;
  const degraded = Object.values(next.sources).some(state=>state==='partial'||state==='unavailable');
  if(!degraded && !next.refreshFailed) return next;
  if((previous.total??previous.rows.length)<(next.total??next.rows.length)) return next;
  return {...previous,sources:next.sources,sourceErrors:next.sourceErrors,refreshFailed:true};
}
