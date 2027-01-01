import { queryOptions } from '@tanstack/react-query';

/** Written when the app is built. A script, because these pages may load scripts of the app and fetch nothing. */
const LIST = '/assets/licences.js';

/** The licences of everything the app is made of, as one text that comes with it. */
export const noticesQuery = queryOptions({
  queryKey: ['notices'],
  networkMode: 'always',
  staleTime: Infinity,
  queryFn: async () => {
    const list: { default: string } = await import(LIST);
    if (typeof list.default !== 'string' || !list.default.trim())
      throw new Error('Empty licence list');
    return list.default;
  },
});
