import {afterEach,expect,it,vi} from 'vitest';
import type {DeploymentFeed,DeploymentRow} from '@tuturuuu/internal-api/infrastructure';
import {type FeedProgress, initialFeed, providerTimings, retainFuller} from './initial-feed';

afterEach(()=>vi.useRealTimers());

const row=(id:string,createdAt:number)=>({id, createdAt, status:'ready'} as DeploymentRow);
const snapshot=(rows:DeploymentRow[]):DeploymentFeed=>({
 generatedAt:new Date().toISOString(),rows, sources:{coordinator:'ok',cloudflare:'ok',github:'unconfigured'},
 unrecorded:0, commitsPending:0,sourceErrors:{}
});

it('serves recent rows immediately without starting a second provider sweep',async()=>{
 const saved=snapshot(Array.from({length:60},(_,n)=>row(String(n),60-n)));
 const load=vi.fn();
 const result=await initialFeed(saved,load,vi.fn());
 expect(result?.rows).toHaveLength(12);
 expect(result?.rows[0]?.id).toBe('0');
 expect(load).not.toHaveBeenCalled();
 expect(saved.rows).toHaveLength(60);
});

it('shows partial real rows while the same complete refresh continues',async()=>{
 vi.useFakeTimers();
 const deferred:Promise<unknown>[]=[];
 let finish!:(feed:DeploymentFeed)=>void;
 const work=new Promise<DeploymentFeed>(resolve=>{finish=resolve});
 const result=initialFeed(undefined,progress=>{
   progress('coordinator',[row('old',1), row('new',2)]);
   return work;
 },promise=>deferred.push(promise));
 await vi.advanceTimersByTimeAsync(1000);
 expect((await result)?.rows.map(r=>r.id)).toEqual(['new','old']);
 expect(deferred).toHaveLength(1);
 finish(snapshot([row('newer',3)]));
 await Promise.all(deferred);
});

it('returns no invented rows when the bounded wait expires',async()=>{
 vi.useFakeTimers();
 const result=initialFeed(undefined,()=>new Promise(()=>{}),vi.fn());
 await vi.advanceTimersByTimeAsync(1000);
 expect(await result).toBeUndefined();
});

it('retains only provider names and elapsed milliseconds even when reads fail',async()=>{
 vi.useFakeTimers();
 const timing=providerTimings();
 const call=timing.measure('cloudflare',async()=>{vi.advanceTimersByTime(25);throw new Error('private')});
 await expect(call).rejects.toThrow();
 expect(timing.header()).toBe('cloudflare;dur=25');
});

it('retains rows and original age when a smaller partial result would silently shrink paging',()=>{
 const saved=snapshot([row('one',1),row('two',2)]);
 saved.generatedAt='2026-12-16T10:00:00Z';
 const partial=snapshot([row('three',3)]);
 partial.sources.cloudflare='partial';
 const result=retainFuller(saved,partial);
 expect(result.rows).toEqual(saved.rows);
 expect(result.generatedAt).toBe(saved.generatedAt);
 expect(result.sources.cloudflare).toBe('partial');
 expect(result.refreshFailed).toBe(true);
 expect(retainFuller(result,snapshot([row('three',3)])).rows).toEqual(partial.rows);
});

it('keeps a failed scan from replacing the last successful list or an equal page with a smaller total',()=>{
 const saved={...snapshot([row('one',1)]),total:899};
 const failed={...snapshot([row('two',2)]),total:503};
 failed.sources.coordinator='unavailable';
 const result=retainFuller(saved,failed);
 expect(result.total).toBe(899);
 expect(result.rows).toEqual(saved.rows);
 expect(result.sources.coordinator).toBe('unavailable');
 expect(retainFuller(undefined,failed)).toBe(failed);
});

it('bounds five paired cold and warm previews while slow readers finish only once',async()=>{
 vi.useFakeTimers();
 for(const delay of [120,250,520,620,750]){
   const deferred:Promise<unknown>[]=[];
   const rows=Array.from({length:12},(_,i)=>row('real-'+i,100-i));
   const load=vi.fn(async(progress:FeedProgress)=>{
     await new Promise(resolve=>setTimeout(resolve,delay));
     progress('coordinator',rows);
     await new Promise(resolve=>setTimeout(resolve,15_000));
     return snapshot(rows);
   });
   let cold:DeploymentFeed|undefined;
   const work=initialFeed(undefined,load,promise=>deferred.push(promise)).then(result=>{cold=result;});
   await vi.advanceTimersByTimeAsync(delay);
   expect(cold?.rows).toEqual(rows);
   await work;
   expect(deferred).toHaveLength(1);
   await vi.advanceTimersByTimeAsync(15_000);
   await Promise.all(deferred);
   const warm=await initialFeed(snapshot(rows),load,vi.fn());
   expect(warm?.rows).toEqual(rows);
   expect(load).toHaveBeenCalledTimes(1);
 }
});

it('prevents late provider requests after the scan budget expires', async()=>{
 vi.useFakeTimers();
 const timing=providerTimings();
 const mock=vi.fn();
 vi.stubGlobal('fetch',mock);
 try{
   await vi.advanceTimersByTimeAsync(23_000);
   await expect(timing.fetcher('coordinator')('https://example.invalid')).rejects.toMatchObject({message:'Deployment scan expired'});
   expect(mock).not.toHaveBeenCalled();
 }finally{vi.unstubAllGlobals();}
});
