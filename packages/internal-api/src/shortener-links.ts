import { z } from 'zod';

export const SHORTENER_LINKS_PATH = '/api/v1/shortener/links';
const reservedSlugs = new Set([
  'admin',
  'api',
  'auth',
  'build-info',
  'dashboard',
  'favicon',
  'health',
  'healthz',
  'login',
  'logout',
  'meet',
  'metrics',
  'robots',
  'shortener',
  'signin',
  'signup',
  'sitemap',
  'status',
  'verify',
  'well-known',
]);

export const shortLinkSlug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,49}$/u)
  .refine((slug) => !reservedSlugs.has(slug));

// Inspect raw input before parsing: WHATWG URL parsing can strip whitespace and
// normalize backslashes, and URLs with userinfo can carry credentials.
const unsafeUrlCharacters = /[\p{Cc}\p{White_Space}\\]/u;
export const shortLinkUrl = z
  .string()
  .max(4096)
  .refine((value) => {
    if (
      !/^https?:\/\/[^/?#@]+(?:[/?#]|$)/iu.test(value) ||
      unsafeUrlCharacters.test(value) ||
      /%(?:0[0-9a-f]|1[0-9a-f]|7f)/iu.test(value)
    )
      return false;
    const url = URL.parse(value);
    return Boolean(url?.hostname && !url.username && !url.password);
  });

const title = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !/\p{Cc}/u.test(value));
const durationUnits = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 } as const;
const duration = z
  .string()
  .regex(/^[1-9][0-9]{0,7}[smhdw]$/u)
  .transform((value) => {
    const unit = value.slice(-1) as keyof typeof durationUnits;
    return Number(value.slice(0, -1)) * durationUnits[unit];
  })
  .pipe(z.number().max(3650 * durationUnits.d));

export const shortLinkExpiry = z.union([
  z.iso
    .datetime({ offset: true })
    .refine((value) => Number.isFinite(Date.parse(value))),
  duration,
]);

export const shortLinkSearch = z.string().trim().min(1).max(100);
export const shortLinkCreate = z
  .strictObject({
    slug: shortLinkSlug.optional(),
    customSlug: shortLinkSlug.optional(),
    url: shortLinkUrl,
    title: title.optional(),
    protected: z.boolean().optional(),
    expires: shortLinkExpiry.optional(),
    dryRun: z.boolean().optional(),
  })
  .refine(({ slug, customSlug }) => !(slug && customSlug));

export const shortLinkUpdate = z
  .strictObject({
    url: shortLinkUrl.optional(),
    title: title.optional(),
    protected: z.boolean().optional(),
    forceProtected: z.boolean().optional(),
    dryRun: z.boolean().optional(),
  })
  .refine(
    ({ url, title, protected: protectedLink }) =>
      url !== undefined || title !== undefined || protectedLink !== undefined
  );

export const shortLinkDelete = z.strictObject({
  yes: z.literal(true),
  forceProtected: z.boolean().optional(),
  dryRun: z.boolean().optional(),
});

export const shortLinkRecord = z.object({
  id: z.uuid(),
  slug: z.string(),
  link: z.string(),
  domain: z.string(),
  title: z.string().nullable(),
  protected: z.boolean(),
  created_at: z.string(),
  expires_at: z.string().nullable(),
});

export const shortLinkPage = z.object({
  links: z.array(shortLinkRecord),
  nextCursor: z.uuid().nullable(),
});

export const shortLinkStats = z.object({
  slug: z.string(),
  total_clicks: z.number().int().nonnegative(),
  first_click_at: z.string().nullable(),
  last_click_at: z.string().nullable(),
});

export const shortLinkPlan = z.object({
  dryRun: z.literal(true),
  action: z.enum(['create', 'update', 'delete']),
  wouldChange: z.boolean(),
  before: shortLinkRecord.nullable(),
  after: shortLinkRecord
    .extend({
      id: z.uuid().nullable(),
      created_at: z.string().nullable(),
    })
    .nullable(),
});
