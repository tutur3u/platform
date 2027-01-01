import { withAppBase } from '@tuturuuu/start-bridge/start/base-path';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { Component, type ReactNode } from 'react';
import type { SharedTaskResponse } from '../app/api/v1/shared/tasks/[shareCode]/response';

type Target = Pick<
  SharedTaskResponse,
  'board' | 'isWorkspaceMember' | 'workspace'
>;

function SharedTaskFailed({ response }: { response: Target }) {
  const t = useTranslations('common.task_sharing');
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="space-y-4 text-center">
        <div className="space-y-2">
          <h1 className="font-semibold text-2xl">{t('open_failed')}</h1>
          <p className="text-muted-foreground">{t('open_failed_hint')}</p>
        </div>
        {/* A plain link loads the board from scratch. Only members can open it. */}
        {response.isWorkspaceMember && (
          <Button asChild>
            <a
              href={withAppBase(
                `/${response.workspace.id}/boards/${response.board.id}`
              )}
            >
              {t('open_board')}
            </a>
          </Button>
        )}
      </div>
    </main>
  );
}

/** Shows a message in place of a shared task that can't be drawn. */
export class SharedTaskBoundary extends Component<
  { children: ReactNode; response: Target },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? (
      <SharedTaskFailed response={this.props.response} />
    ) : (
      this.props.children
    );
  }
}
