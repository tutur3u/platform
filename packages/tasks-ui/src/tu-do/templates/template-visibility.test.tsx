import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SaveAsTemplateDialog } from './save-as-template-dialog';
import { EditTemplateDialog } from './templateId/edit-template-dialog';

const checkWorkspacePermission = vi.hoisted(() => vi.fn());

vi.mock('@tuturuuu/internal-api/settings', () => ({
  checkWorkspacePermission,
}));
vi.mock('@tuturuuu/ui/hooks/use-workspace-user', () => ({
  useWorkspaceUser: () => ({ data: { id: 'user-1' } }),
}));
vi.mock('next-intl', () => ({
  useTranslations: (namespace?: string) => (key: string) =>
    namespace ? `${namespace}.${key}` : key,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@tuturuuu/ui/custom/file-uploader', () => ({
  FileUploader: () => null,
}));
vi.mock('@tuturuuu/ui/lib/template-background', () => ({
  deleteTemplateBackground: vi.fn(),
  handleTemplateBackgroundUpload: vi.fn(),
}));
vi.mock('@tuturuuu/ui/select', () => ({
  Select: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SelectContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <div data-testid={`visibility-${value}`}>{children}</div>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

const board = { id: 'board-1', name: 'Board', ws_id: 'ws-1' };

function show(dialog: ReactNode) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      {dialog}
    </QueryClientProvider>
  );
}

function editDialog(visibility: 'private' | 'public') {
  return (
    <EditTemplateDialog
      onOpenChange={vi.fn()}
      open
      templateDescription={null}
      templateId="template-1"
      templateName="Template"
      templateVisibility={visibility}
      wsId="ws-1"
    />
  );
}

const saveDialog = (
  <SaveAsTemplateDialog board={board} onOpenChange={vi.fn()} open />
);

describe('template visibility choices', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['save', () => saveDialog],
    ['edit', () => editDialog('private')],
  ])(
    'offers public in the %s dialog with manage_projects',
    async (_, dialog) => {
      checkWorkspacePermission.mockResolvedValue({ hasPermission: true });
      show(dialog());
      expect(await screen.findByTestId('visibility-public')).toBeTruthy();
    }
  );

  it.each([
    ['save', () => saveDialog],
    ['edit', () => editDialog('private')],
  ])(
    'offers private and workspace in the %s dialog to other members',
    async (_, dialog) => {
      checkWorkspacePermission.mockResolvedValue({ hasPermission: false });
      show(dialog());
      await waitFor(() =>
        expect(checkWorkspacePermission).toHaveBeenCalledWith(
          'ws-1',
          'manage_projects'
        )
      );
      expect(screen.getByTestId('visibility-private')).toBeTruthy();
      expect(screen.getByTestId('visibility-workspace')).toBeTruthy();
      expect(screen.queryByTestId('visibility-public')).toBeNull();
    }
  );

  it('keeps the current choice for a template that is already public', () => {
    checkWorkspacePermission.mockResolvedValue({ hasPermission: false });
    show(editDialog('public'));
    expect(screen.getByTestId('visibility-public')).toBeTruthy();
  });
});
