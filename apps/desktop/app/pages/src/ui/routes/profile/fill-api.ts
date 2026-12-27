import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import { PROFILE_IDS } from '../../../mind/types';
import type { ConnectedList, Draft, FillField, FillKind, FillState, ModelField, Plan } from '../../../profile/types';
import { isModelField } from '../../../profile/types';
import type { FinderModel } from '../../../review/types';
import { ApiError, api } from '../../api';
import { useI18n } from '../../i18n';
import { putBack } from '../../lib/put-back';
import { localProvidersQuery } from '../../local-ai-api';
import { useMindChanged } from '../../mind-api';
import { settingsQuery } from '../../settings-api';
import { type Accepted, answerTo, type Edits, together } from './answers';
import { installedHere } from './typed';

/** What is linked to the person, or to one organization. */
export const connectedQuery = (organization?: string) => queryOptions({
  queryKey: ['mind', 'connected', organization ?? 'me'],
  queryFn: () => api<ConnectedList>(organization ? `/api/profile/organizations/${organization}/connected` : '/api/profile/connected'),
});

/**
 * Drafts for the profile or one organization, by its id, and every answer to them. `saved` ends once typed text is saved,
 * and `replace` lets go of it.
 */
export function useProfileFill({ organization, saved, current, replace }: { organization?: string; saved: () => Promise<void>; current: (field: FillField) => string; replace: (fields: FillField[]) => void }) {
  const kind: FillKind = organization ? 'organization' : 'me';
  const path = organization ? `/api/profile/organizations/${organization}/fill` : '/api/profile/fill';
  const key = ['mind', 'fill', organization ?? 'me'];
  const byModel = (field: FillField) => isModelField(field, kind);
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const changed = useMindChanged();
  // Settings open over the page, so a model chosen there is asked for again here.
  const chosen = useQuery(settingsQuery).data?.values;
  const which = ['ask', 'generate'].map((task) => `${chosen?.[`default.${task}.provider` as 'default.ask.provider']} ${chosen?.[`default.${task}.model` as 'default.ask.model']}`).join();
  const query = useQuery({
    queryKey: [...key, which], queryFn: () => api<FillState>(path), placeholderData: (before) => before,
    refetchOnWindowFocus: 'always', refetchInterval: ({ state }) => state.data?.running ? 1_200 : false,
  });
  const [picked, setPicked] = useState<string>();
  const defaults = query.data?.models ?? [];
  const servers = useQuery({ ...localProvidersQuery, enabled: Boolean(query.data) && !defaults.some(({ place }) => place === 'device') }).data;
  const here = query.data ? installedHere(servers ?? [], defaults) : [];
  const named = (item: FinderModel) => `${item.provider} ${item.model}` === picked;
  // One that is installed here joins the list only once the person picked it.
  const models = [...defaults, ...here.flatMap((item) => named(item.model) ? [item.model] : [])];
  const model = models.find(named) ?? models[0];
  /** What a model elsewhere would get, waiting for a yes. */
  const [asking, setAsking] = useState<{ plan: Plan; fields: FillField[] }>();
  /** Drafts the person changed. Kept here, so every way of accepting saves their words. */
  const [edits, setEdits] = useState<Edits>({});
  const put = (state: FillState) => client.setQueryData([...key, which], state);
  const onError = (error: unknown) => { toast.error(errorMessage(error)); void client.invalidateQueries({ queryKey: ['mind'] }); };

  const plan = useMutation({
    mutationFn: async ({ fields, model: to }: { fields: FillField[]; model: FinderModel }) => {
      await saved();
      return { fields, plan: await api<Plan>(`${path}/plan`, { method: 'POST', body: { fields, locale: language, provider: to.provider, model: to.model } }) };
    },
    // With nothing to send there is nothing to agree to.
    onSuccess: ({ fields, plan: made }) => {
      if (made.fields.length) { setAsking({ fields, plan: made }); return; }
      setAsking(undefined);
      const direct = fields.filter((field) => !byModel(field));
      if (direct.length) start.mutate({ fields: direct });
      else void client.invalidateQueries({ queryKey: key });
    }, onError,
  });
  const start = useMutation({
    mutationFn: async ({ fields, keys, to }: { fields: FillField[]; keys?: Partial<Record<ModelField, string>>; to?: FinderModel }) => {
      await saved();
      return api<FillState>(`${path}/start`, { method: 'POST', body: { fields, locale: language, ...(to && { provider: to.provider, model: to.model }), keys } });
    },
    onSuccess: (state) => { setAsking(undefined); put(state); },
    onError: (error) => {
      // That question was answered already, or another window asked a newer one.
      if (error instanceof ApiError && error.code === 'profile_confirm') setAsking(undefined);
      onError(error);
    },
  });
  const undo = useMutation({
    mutationFn: async (fields: FillField[]) => { await saved(); return putBack<FillState>(t, `${path}/undo`, { fields }); },
    onSuccess: async (state, fields) => { replace(fields); put(state); await changed(); }, onError,
  });
  const accept = useMutation({
    mutationFn: async (items: Accepted[]) => {
      await saved();
      return api<FillState>(`${path}/accept`, { method: 'POST', body: { items } });
    },
    onSuccess: async (state, items) => {
      const fields = items.map(({ field }) => field);
      replace(fields);
      setEdits((before) => Object.fromEntries(Object.entries(before).filter(([field]) => !fields.includes(field as FillField))));
      put(state);
      await changed();
    }, onError,
  });
  const change = useMutation({
    mutationFn: ({ to, method = 'POST', body }: { to?: string; method?: string; body?: unknown }) => api<FillState>(to ? `${path}/${to}` : path, { method, body }),
    onSuccess: put, onError,
  });

  const running = Boolean(query.data?.running);
  return {
    /** The record of the person or the organization. */
    record: organization ?? PROFILE_IDS.me,
    kind, query, state: query.data, models, model, pick: setPicked, asking,
    /** Installed here, for the person to pick by name. Empty once a model on this computer is in use. */
    offers: model?.place === 'device' ? [] : here,
    busy: plan.isPending || start.isPending || accept.isPending || undo.isPending || running,
    saving: accept.isPending || undo.isPending,
    /** Starts at once when nothing leaves this computer, and asks first otherwise. */
    fill: (fields: FillField[]) => {
      if (model && model.place !== 'device' && fields.some(byModel)) plan.mutate({ fields, model });
      else start.mutate({ fields, to: fields.some(byModel) ? model : undefined });
    },
    planning: plan.isPending,
    agree: () => {
      if (!asking) return;
      const { fields, plan: { model: to, fields: planned } } = asking;
      const keys = Object.fromEntries(planned.map(({ field, key }) => [field, key]));
      start.mutate({ fields: fields.filter((field) => !byModel(field) || keys[field as ModelField]), to, keys });
    },
    refuse: () => setAsking(undefined),
    stop: () => change.mutate({ method: 'DELETE' }),
    accept: (items: Accepted[]) => accept.mutate(items),
    /** What accepting one draft would save, and what accepting all of them would. */
    answer: (draft: Draft) => answerTo(draft, edits, current(draft.field)),
    all: () => together(query.data?.drafts ?? [], edits, current),
    edit: (draft: Draft, text: string) => setEdits((before) => ({ ...before, [draft.field]: { at: draft.at, text, before: before[draft.field]?.at === draft.at ? before[draft.field]!.before : draft.before } })),
    undo: (field: FillField) => undo.mutate([field]),
    skip: (fields: FillField[]) => change.mutate({ to: 'skip', body: { fields } }),
    configure: (body: { chats: boolean }) => change.mutate({ to: 'options', method: 'PUT', body }),
    /** Leaves a source out. A question that is open is put together again without it. */
    leave: (key: string, out: boolean) => change.mutate({ to: 'leave', body: { key, out } }, {
      onSuccess: () => { if (asking) plan.mutate({ fields: asking.fields, model: asking.plan.model }); },
    }),
  };
}
export type ProfileFillActions = ReturnType<typeof useProfileFill>;
