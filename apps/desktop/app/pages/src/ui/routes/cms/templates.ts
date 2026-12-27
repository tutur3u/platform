import type {
  CmsField,
  Draft,
  FieldType,
  Scope,
  SectionContent,
} from './model';

/** The words of a label, by the end of their name in the texts. */
type Label =
  | 'displayName'
  | 'tagline'
  | 'location'
  | 'featuredGallerySlugs'
  | 'author'
  | 'publishedOn'
  | 'tags'
  | 'seoDescription'
  | 'category'
  | 'duration'
  | 'featured'
  | 'style'
  | 'downloadLabel'
  | 'medium'
  | 'completedOn'
  | 'price'
  | 'currency'
  | 'available'
  | 'sku'
  | 'genre'
  | 'status'
  | 'contentWarnings'
  | 'url'
  | 'platform'
  | 'isPrimary';
interface TemplateField {
  key: Label;
  type: FieldType;
  scope?: Scope;
  required?: boolean;
  options?: string[];
}
const field = (
  key: Label,
  type: FieldType = 'string',
  more: Omit<TemplateField, 'key' | 'type'> = {}
): TemplateField => ({ key, type, ...more });
const META = { scope: 'metadata' } as const;

/** The ready-made templates of the web app: the same addresses, keys, types and choices. */
export const TEMPLATES = [
  {
    id: 'blog-posts',
    body: true,
    fields: [
      field('author'),
      field('publishedOn', 'date'),
      field('tags', 'string-array'),
      field('seoDescription', 'markdown', META),
    ],
  },
  {
    id: 'profile',
    body: true,
    fields: [
      field('displayName', 'string', { required: true }),
      field('tagline'),
      field('location'),
      field('featuredGallerySlugs', 'string-array'),
    ],
  },
  {
    id: 'gallery',
    body: true,
    fields: [
      field('medium', 'string', {
        options: ['digital', 'tattoo', 'flash', 'commission'],
      }),
      field('style', 'string-array'),
      field('completedOn', 'date'),
      field('featured', 'boolean'),
    ],
  },
  {
    id: 'shop-products',
    body: true,
    fields: [
      field('price', 'number'),
      field('currency'),
      field('available', 'boolean'),
      field('sku', 'string', META),
    ],
  },
  {
    id: 'writing-worlds',
    body: true,
    fields: [
      field('genre'),
      field('status', 'string', {
        options: ['drafting', 'revising', 'published'],
      }),
      field('contentWarnings', 'string-array'),
    ],
  },
  {
    id: 'voice-reels',
    body: true,
    fields: [
      field('category'),
      field('duration'),
      field('featured', 'boolean'),
      field('style'),
      field('downloadLabel'),
    ],
  },
  {
    id: 'social-links',
    body: false,
    fields: [
      field('url', 'string', { required: true }),
      field('platform'),
      field('isPrimary', 'boolean'),
    ],
  },
] as const satisfies readonly {
  id: string;
  body: boolean;
  fields: TemplateField[];
}[];
export type Template = (typeof TEMPLATES)[number];
type Words =
  | `cms.template.${Template['id']}`
  | `cms.template.${Template['id']}.hint`
  | `cms.field.${Label}`;

/** A new section made from a template, or an empty one with a title and a main body. */
export function sectionFrom(
  template: Template | undefined,
  title: string,
  slug: string,
  t: (key: Words) => string
): Draft<SectionContent> {
  const fields = (template?.fields ?? []).map(
    (one: TemplateField): CmsField => ({
      key: one.key,
      label: t(`cms.field.${one.key}`),
      description: '',
      scope: one.scope ?? 'profile_data',
      type: one.type,
      required: one.required ?? false,
      options: one.options ?? [],
    })
  );
  return {
    title,
    content: {
      format: 1,
      slug,
      type: template?.id ?? 'pages',
      description: template ? t(`cms.template.${template.id}.hint`) : '',
      body: template?.body ?? true,
      fields,
    },
  };
}
