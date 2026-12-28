import {
  keepPreviousData,
  type QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type {
  LookCall,
  LookCalls,
  LookState,
} from '../../../../../src/shared/theme/calls';
import type {
  OwnId,
  Recipe,
  ThemeId,
} from '../../../../../src/shared/theme/look';
import { isReadyId } from '../../../../../src/shared/theme/ready';
import { showLanguage, useI18n } from '../../i18n';
import { writePreference } from '../../preferences';
import { applyReadingPreferences, storedTextSize } from '../../reading';
import { applyLook, applyTextSize, currentLook, watchLook } from '../../theme';
import { paint } from './paint';

/** How this page reaches the app around it. It rejects when the app refuses a call. */
export interface LookBridge {
  call<Name extends LookCall>(
    name: Name,
    given: LookCalls[Name]['given']
  ): Promise<LookCalls[Name]['answer']>;
  /** Runs when the look was changed, here or on another page. */
  onChange(run: () => void): void;
}

let bridge: LookBridge | null = null;
let state: LookState | undefined;
const ask: LookBridge['call'] = async (name, given) => {
  if (!bridge) throw new Error('The look is not connected');
  return bridge.call(name, given);
};

const KEY = ['app-look'];

/** Only appearance changes cross into the fresh Settings cache. Never replay
 * a previous account's query results when opening a new session. */
export const followAppearance = (parent: QueryClient, current: QueryClient) =>
  parent.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    const key = event.query.queryKey;
    if (key.length === 1 && key[0] === KEY[0])
      current.setQueryData(KEY, event.query.state.data);
  });
const lookQuery = queryOptions({
  queryKey: KEY,
  queryFn: () => ask('state', {}),
  staleTime: Number.POSITIVE_INFINITY,
  networkMode: 'always',
});
const iconsQuery = (badge: boolean) =>
  queryOptions({
    queryKey: ['app-icons', badge],
    queryFn: () => ask('icons', { badge }),
    staleTime: Number.POSITIVE_INFINITY,
    networkMode: 'always',
    placeholderData: keepPreviousData,
  });

/**
 * These pages keep the usual look and follow the system in Lumen's own settings. The app decides on light or dark for
 * the system they see, and gives the colours on top. So one choice reaches every page, and Lumen needs no second one.
 */
const plain = () =>
  applyLook({
    design: 'sorbet',
    palette: 'sorbet',
    theme: 'system',
    textSize: storedTextSize(),
  });

const applyCalm = (calm: boolean) => {
  writePreference('lumen.reduceMotion', `${calm}`);
  applyReadingPreferences();
};

/** Once, before the first page is drawn. The first picture has the right colours already. */
export async function startLook(to: LookBridge, client: QueryClient) {
  bridge = to;
  const show = () => {
    if (state) paint(state);
  };
  const read = async () => {
    state = await to.call('state', {});
    client.setQueryData(KEY, state);
    if (state.textSize && state.textSize !== storedTextSize())
      applyTextSize(state.textSize);
    if (state.calm !== null) applyCalm(state.calm);
    if (state.language) showLanguage(state.languageNow);
    show();
  };
  plain();
  watchLook(() => {
    const { design, palette, theme } = currentLook();
    if (design !== 'sorbet' || palette !== 'sorbet' || theme !== 'system') {
      // Chosen in one of Lumen's own places, such as the command menu. It counts for the whole app.
      if (theme !== 'system')
        void to.call('mode', { mode: theme }).catch(() => undefined);
      if (palette !== 'sorbet' && isReadyId(palette))
        void to.call('theme', { theme: palette }).catch(() => undefined);
      plain();
    }
    // Light and dark have colours of their own.
    show();
  });
  to.onChange(() => void read().catch(() => undefined));
  await read().catch(() => undefined);
}

/** For the command menu, which is built outside a page: the look now, and choosing a theme with the way back. */
export const lookNow = () => state;
export async function takeTheme(theme: ThemeId): Promise<() => void> {
  const { theme: before, edit } = state ?? { theme: 'sorbet', edit: null };
  await ask('theme', { theme });
  return () =>
    void ask('theme', { theme: before })
      .then(() => edit && ask('edit', { edit }))
      .catch(() => undefined);
}

export const useLook = () => useQuery(lookQuery).data;
/** With the sign of the app's channel, or without it. */
export const useIcons = (badge: boolean) => useQuery(iconsQuery(badge)).data;
/** Both kinds, before a page shows them. */
export const loadIcons = (client: QueryClient) =>
  Promise.all(
    [true, false].map((badge) => client.prefetchQuery(iconsQuery(badge)))
  );
export const useIconsFailed = (badge: boolean) =>
  useQuery(iconsQuery(badge)).isError;

type Change =
  | 'mode'
  | 'theme'
  | 'edit'
  | 'textSize'
  | 'cursor'
  | 'calm'
  | 'language'
  | 'icon'
  | 'badge'
  | 'appRows';

export function useLookActions() {
  const client = useQueryClient();
  const { t } = useI18n();
  const failed = () => void toast.error(t('appearance.failed'));
  const again = () => client.invalidateQueries({ queryKey: KEY });
  const change = useMutation({
    networkMode: 'always',
    // One after the other, so that the last choice wins.
    scope: { id: 'look' },
    mutationFn: (given: Partial<Pick<LookState, Change>>) => {
      const [name] = Object.keys(given) as Change[];
      return ask(name!, given as never);
    },
    onMutate: async (given) => {
      await client.cancelQueries({ queryKey: KEY });
      const state = client.getQueryData<LookState>(KEY);
      if (!state) return;
      // Another theme starts without the changes to the one before.
      const next = { ...state, ...(given.theme && { edit: null }), ...given };
      client.setQueryData(KEY, next);
      // At once, not only when the app has answered.
      paint(next);
      if (given.textSize) applyTextSize(given.textSize);
      if (typeof given.calm === 'boolean') applyCalm(given.calm);
    },
    onError: failed,
    onSettled: async () => {
      await again();
      const state = client.getQueryData<LookState>(KEY);
      if (state) paint(state);
    },
  });
  const run = async <Value>(
    does: () => Promise<Value>
  ): Promise<Value | undefined> => {
    try {
      return await does();
    } catch {
      failed();
      return undefined;
    } finally {
      void again();
    }
  };
  return {
    choose: (given: Partial<Pick<LookState, Change>>) => change.mutate(given),
    /** The id, or undefined if it was not saved. */
    save: (id: OwnId | null, recipe: Recipe) =>
      run(() => ask('save', { id, recipe })),
    remove: (id: OwnId) => run(() => ask('remove', { id })),
    bringIn: () => run(() => ask('import', {})),
    takeOut: (id: OwnId) => run(() => ask('export', { id })),
  };
}
