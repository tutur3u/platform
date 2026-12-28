import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type { Change, Receipt, Report } from '../review/types';
import { useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { useInvalidateLinks } from './learning-api';
import { counted } from './lib/counted';

export const reviewUrl = (collection:string,key?:string) =>
  '/api/graph/review'+(key?'/'+key:'')+(collection?'?'+new URLSearchParams({collection}):'');

export function useGraphReview(collection:string,enabled:boolean) {
  const {t,errorMessage} = useI18n();
  const invalidate = useInvalidateLinks();
  const client = useQueryClient();
  const [last,setLast] = useState<{change:Change;scope:string;n:number}>();
  const report = useQuery({
    queryKey:['graph','review',collection],enabled,refetchOnWindowFocus:true,
    queryFn:({signal})=>api<Report>(reviewUrl(collection),{signal}),
  });
  const change = useMutation({
    mutationFn:({change,scope}:{change:Change;scope:string})=>api<Receipt>(reviewUrl(scope),{method:'POST',body:change}),
    onSuccess:({changed,undo},{scope})=>{
      setLast(undo && {change:undo,scope,n:changed});
      toast.success(t(counted('review.done',changed),{n:changed}),{
        duration:8000,
        action:undo?{label:t('review.undo'),onClick:()=>change.mutate({change:undo,scope})}:undefined,
      });
    },
    onError:(error,{change:{action}})=>{
      if (action==='undo' || action==='restore') setLast(undefined);
      toast.error(errorMessage(error));
    },
    onSettled:async()=>{
      await Promise.all([invalidate(),...['record','record-history','relationship-history'].map(key=>client.invalidateQueries({queryKey:[key]}))]);
    },
  });
  return {
    report,busy:change.isPending,
    /** Takes back the latest decision, for as long as the page is open. */
    undo:last && {n:last.n,run:()=>{if(!change.isPending) change.mutate({change:last.change,scope:last.scope});}},
    act:(request:Change,done?:()=>void)=>{if(enabled && !change.isPending) change.mutate({scope:collection,change:request},{onSuccess:()=>done?.()});},
  };
}

export type Review = ReturnType<typeof useGraphReview>;
