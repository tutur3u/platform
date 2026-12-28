export const PROFILE = 'https://tuturuuu.com/api/v1/users/me/profile';
export const UNREAD = 'https://tuturuuu.com/api/v1/notifications/unread-count';
export const PLACE = { x: 8, y: 700, width: 200, height: 38 };
export const ALL = { news: true, settings: true };
export const NOBODY = { name: '', picture: '', unread: null };
export const UNKNOWN = { ...NOBODY, name: 'Your account', nameless: true };
export const ANNA = { name: 'Anna Lê', picture: '', unread: 2 };
export const minutes = (count: number) => count * 60_000;

export const settle = async () => {
  for (let i = 0; i < 20; i += 1)
    await new Promise((resolve) => setImmediate(resolve));
};
export const json = (value: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(value), init);
