import type { DatasetTemplate } from '../components/dataset-dialog';
import type { MessageKey } from '../i18n/en';

/** Starting points offered on first run. Names and labels follow the interface language. */
export const STARTER_TEMPLATES: { id: string; title: MessageKey; build: (t: (key: MessageKey) => string) => DatasetTemplate }[] = [
  {
    id: 'onboarding',
    title: 'template.onboarding',
    build: (t) => ({
      name: t('template.onboarding'),
      fields: [
        { key: 'title', label: t('field.title'), type: 'text' },
        { key: 'details', label: t('field.details'), type: 'longtext' },
        { key: 'owner', label: t('template.owner'), type: 'text' },
        { key: 'due_date', label: t('field.due_date'), type: 'date' },
        { key: 'done', label: t('field.done'), type: 'boolean' },
        { key: 'tags', label: t('field.tags'), type: 'text' },
      ],
    }),
  },
  {
    id: 'contacts',
    title: 'template.contacts',
    build: (t) => ({
      name: t('template.contacts'),
      fields: [
        { key: 'name', label: t('field.name'), type: 'text' },
        { key: 'email', label: t('field.email'), type: 'text' },
        { key: 'organisation', label: t('field.organisation'), type: 'text' },
        { key: 'tags', label: t('field.tags'), type: 'text' },
        { key: 'note', label: t('field.note'), type: 'longtext' },
      ],
    }),
  },
  {
    id: 'research',
    title: 'template.research',
    build: (t) => ({
      name: t('template.research'),
      fields: [
        { key: 'title', label: t('field.title'), type: 'text' },
        { key: 'source', label: t('template.source'), type: 'text' },
        { key: 'summary', label: t('template.summary'), type: 'longtext' },
        { key: 'tags', label: t('field.tags'), type: 'text' },
      ],
    }),
  },
];
