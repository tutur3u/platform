/** Registered apps outside the active mount list: name, shared base, own host. */
export const INACTIVE_MOUNT_APPS = [
  ['ai', '/ai', 'https://ai.tuturuuu.com'],
  ['chat', '/chat', 'https://chat.tuturuuu.com'],
  ['cms', '/cms', 'https://cms.tuturuuu.com'],
  ['drive', '/drive', 'https://drive.tuturuuu.com'],
  ['forms', '/forms', 'https://forms.tuturuuu.com'],
  ['git', '/git', 'https://git.tuturuuu.com'],
  ['inventory', '/inventory', 'https://inventory.tuturuuu.com'],
  ['storefront', '/storefront', 'https://storefront.tuturuuu.com'],
  ['track', '/track', 'https://track.tuturuuu.com'],
  ['whiteboards', '/whiteboards', 'https://whiteboards.tuturuuu.com'],
  ['wiki', '/wiki', 'https://wiki.tuturuuu.com'],
] as const;

/** A page of each app that its proxy serves only to a signed-in person. */
export const PROTECTED_PAGES: Record<
  (typeof INACTIVE_MOUNT_APPS)[number][0],
  string
> = {
  ai: '/personal/playground?tab=models',
  chat: '/personal?scope=workspaces',
  cms: '/personal/media?tab=drafts',
  drive: '/personal?folder=a%20b',
  forms: '/personal/forms?tab=mine',
  git: '/-/internal/repositories?q=web',
  inventory: '/personal/catalog?tab=stock',
  storefront: '/orders?tab=1',
  track: '/personal/timer?tab=history',
  whiteboards: '/personal?sort=name',
  wiki: '/personal?view=recent',
};

export const DEEP_LINK = '/f/code-1?from=mail&next=%2Fz';

/** The callback an app gives the sign-in page, on `base` or its own host. */
export function verifyTokenUrl(base: string, nextUrl?: string) {
  const url = new URL(
    `${base}/verify-token`.replace(/^\//u, 'https://tuturuuu.com/')
  );
  if (nextUrl !== undefined) url.searchParams.set('nextUrl', nextUrl);
  return url.href;
}
