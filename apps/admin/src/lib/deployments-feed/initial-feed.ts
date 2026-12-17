import type { DeploymentFeed, DeploymentRow } from '@tuturuuu/internal-api/infrastructure';

const PREVIEW_ROWS = 12;
const WAIT_MS = 800;

export {retainFuller} from './snapshot';
export type FeedProgress = (rows: DeploymentRow[]) => void;

/** Only a presentation hint for the default list. Never a source for cursors,
 * filters, counts, timeline, release actions or the complete snapshot cache. */
export async function initialFeed(
  cached: DeploymentFeed | undefined,
  load: (progress: FeedProgress) => Promise<DeploymentFeed>,
  defer: (work: Promise<unknown>) => void
): Promise<DeploymentFeed | undefined> {
  if (cached?.rows.length) return { ...cached, rows: cached.rows.slice(0, PREVIEW_ROWS) };
  let buffer: DeploymentRow[] = [];
  let waiting = true;
  let enough!: () => void;
  const ready = new Promise<void>((resolve) => { enough = resolve; });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, WAIT_MS); });
  try {
    const work = load((rows) => {
      if (!waiting || !rows.length) return;
      buffer = [...buffer, ...rows].sort((a,b)=> b.createdAt - a.createdAt).slice(0,PREVIEW_ROWS);
      if (buffer.length >= PREVIEW_ROWS) enough();
    }).catch(() => undefined);
    const result = await Promise.race([work, ready, timeout]);
    if (result) return result.rows.length ? { ...result, rows: result.rows.slice(0, PREVIEW_ROWS) } : undefined;
    defer(work);
    if (!buffer.length) return undefined;
    return {
      generatedAt: new Date().toISOString(),
      rows:buffer,
      sources: { coordinator:'partial', cloudflare:'partial', github:'unconfigured' },
      unrecorded:0, commitsPending:0,sourceErrors:{}
    };
  } finally {
    waiting = false;
    clearTimeout(timer);
  }
}

type Provider = 'coordinator' | 'cloudflare' | 'github';
const timingByFeed = new WeakMap<DeploymentFeed,string>();
export function feedTiming(feed: DeploymentFeed){
 return timingByFeed.get(feed);
}

/** Measure upstream response latency only. No URL, identifier, actor, or error text. */
export function providerTimings(){
  // Stay below the Worker request extension limit, including queued reads.
  const until=Date.now()+22_000;
  const deadline = AbortSignal.timeout(22_000);
  const values:string[]=[];
  let length=0;
  async function measure<T>(provider:Provider, read:()=>Promise<T>):Promise<T>{
    const start=Date.now();
    try { return await read(); }
    finally {
      const value=provider+';dur='+Math.max(0,Date.now()-start);
      if(length+value.length+2<=6000){
        values.push(value); length+=value.length+2;
      }
    }
  }
  const header=()=>values.join(', ');
  return {
    measure, header,
    record(feed:DeploymentFeed){ timingByFeed.set(feed,header()); },
    fetcher:(provider:Provider)=>((input:RequestInfo|URL,init?:RequestInit)=> {
      if(deadline.aborted || Date.now()>=until) return Promise.reject(new Error('Deployment scan expired'));
      const signal=init?.signal ? AbortSignal.any([deadline,init.signal]) : deadline;
      return measure(provider,()=>fetch(input,{...init,signal}));
    }) as typeof fetch
  };
}

