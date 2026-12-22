import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type { Change, Fact, Receipt, Report } from '../review/types';
import { api } from './api';
import { useI18n } from './i18n';
import { useInvalidateLinks } from './learning-api';

export type Translate = ReturnType<typeof useI18n>['t'];

export function explain({kind,value}:Fact,t:Translate) {
  const [code,count] = value.split(':');
  if (code==='topics' || code==='phrases' || code==='common') return t(`review.${code}`,{n:count ?? 1});
  if (code==='email' || code==='url' || code==='mutual') return t(`review.${code}`);
  if (kind==='changed') return t('review.changed');
  if (kind==='isolated') return t('review.isolated');
  if (kind==='duplicate') return t(code==='same-title'?'review.duplicateTitle':'review.sameContent');
  if (kind==='missing') return t(code==='content'?'review.empty':'review.missing');
  return t('review.mention');
}

export const reviewUrl = (collection:string,key?:string) =>
  '/api/graph/review'+(key?'/'+key:'')+(collection?'?'+new URLSearchParams({collection}):'');

export function useGraphReview(collection:string,enabled:boolean) {
  const {t,errorMessage} = useI18n();
  const invalidate = useInvalidateLinks();
  const client = useQueryClient();
  const report = useQuery({
    queryKey:['graph','review',collection],enabled,refetchOnWindowFocus:true,
    queryFn:({signal})=>api<Report>(reviewUrl(collection),{signal}),
  });
  const change = useMutation({
    mutationFn:({change,scope}:{change:Change;scope:string})=>api<Receipt>(reviewUrl(scope),{method:'POST',body:change}),
    onSuccess:({changed,undo},{scope})=>{
      toast.success(t('review.done',{n:changed}),{
        duration:8000,
        action:undo?{label:t('review.undo'),onClick:()=>change.mutate({change:undo,scope})}:undefined,
      });
    },
    onError:(error)=>{toast.error(errorMessage(error));},
    onSettled:async()=>{
      await Promise.all([invalidate(),...['record','record-history','relationship-history'].map(key=>client.invalidateQueries({queryKey:[key]}))]);
    },
  });
  return {
    report,busy:change.isPending,
    act:(request:Change,done?:()=>void)=>{if(enabled && !change.isPending) change.mutate({scope:collection,change:request},{onSuccess:()=>done?.()});},
  };
}

export type Review = ReturnType<typeof useGraphReview>;
