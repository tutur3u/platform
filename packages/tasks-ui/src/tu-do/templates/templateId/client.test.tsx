import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BoardTemplateWithContent } from '../types';
import TemplateDetailClient from './client';

const state = vi.hoisted(() => ({ locale: 'en' }));

vi.mock('next-intl', () => ({
  useLocale: () => state.locale,
  useTranslations: () => (key: string) => key,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn() }),
}));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('./edit-template-dialog', () => ({ EditTemplateDialog: () => null }));
vi.mock('./share-template-dialog', () => ({ ShareTemplateDialog: () => null }));
vi.mock('./use-template-dialog', () => ({ UseTemplateDialog: () => null }));

const template: BoardTemplateWithContent = {
  id: 'template-1',
  wsId: 'ws-1',
  createdBy: null,
  sourceBoardId: null,
  name: 'Template',
  description: null,
  visibility: 'private',
  createdAt: '2026-11-01T12:00:00',
  updatedAt: '2026-11-01T12:00:00',
  isOwner: false,
  stats: { lists: 1, tasks: 1, labels: 0 },
  content: {
    labels: [],
    lists: [
      {
        name: 'List',
        status: 'active',
        color: null,
        position: 0,
        archived: false,
        tasks: [
          {
            name: 'Task',
            description: null,
            priority: null,
            completed: false,
            start_date: '2026-12-05T12:00:00',
            end_date: '2026-12-16T12:00:00',
          },
        ],
      },
    ],
    settings: {},
  },
};

describe('TemplateDetailClient', () => {
  it.each([
    ['en', 'Dec 05, 2026', 'Dec 16, 2026'],
    ['vi', '5 thg 12 năm 2026', '16 thg 12 năm 2026'],
  ])('shows the task dates in %s', (locale, start, end) => {
    state.locale = locale;
    render(<TemplateDetailClient template={template} wsId="ws-1" />);

    expect(screen.getByText(start)).toBeInTheDocument();
    expect(screen.getByText(end)).toBeInTheDocument();
  });
});
