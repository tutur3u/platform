import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Circle } from '@tuturuuu/icons/lucide';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import type { Workspace } from '../../workspaces/catalog';
import { WORKSPACE_COLORS, type WorkspaceLook } from '../../workspaces/looks';
import { api } from '../api';
import { useI18n } from '../i18n';
import { DATASET_ICONS } from '../lib/dataset-icons';
import { IconPicker } from './icon-picker';
import './workspace-look.css';

const PLAIN = 'Layers';

/** The icon a person chose for a workspace. Without a choice there is none, and the name stands alone. */
export function WorkspaceIcon({ workspace: { icon, color }, always, className = 'size-4' }: { workspace: WorkspaceLook; always?: boolean; className?: string }) {
  if (!icon && !color && !always) return null;
  const { Icon } = DATASET_ICONS.find((item) => item.name === icon) ?? DATASET_ICONS.find((item) => item.name === PLAIN)!;
  return <Icon aria-hidden="true" data-tint={color} className={`workspace-tint shrink-0 text-muted-foreground ${className}`} />;
}

/** Chooses the icon and color of a workspace. Each choice is saved at once. */
export function WorkspaceLookDialog({ workspace, onClose }: { workspace?: Workspace; onClose: () => void }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: ({ id, icon = null, color = null }: { id: string; icon?: string | null; color?: string | null }) =>
      api(`/api/workspaces/${id}/look`, { method: 'POST', body: { icon, color } }),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => client.invalidateQueries({ queryKey: ['workspaces'], exact: true }),
  });
  return (
    <Dialog open={Boolean(workspace)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('spaces.look')}</DialogTitle>
          <DialogDescription className="wrap-anywhere">{workspace?.name}</DialogDescription>
        </DialogHeader>
        {workspace && <div className="grid gap-4 text-sm">
          <div className="flex items-center justify-between gap-4">
            <span>{t('spaces.icon')}</span>
            <IconPicker value={workspace.icon} fallback={PLAIN} disabled={save.isPending} label={t('icon.change', { name: workspace.name })}
              onChange={(icon) => save.mutate({ id: workspace.id, icon, color: workspace.color })}>
              <WorkspaceIcon workspace={workspace} always className="size-5" />
            </IconPicker>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <span id="workspace-color">{t('spaces.color')}</span>
            <div role="group" aria-labelledby="workspace-color" className="flex gap-1">
              {([undefined, ...WORKSPACE_COLORS] as const).map((color) => {
                const name = t(`spaces.color.${color ?? 'none'}`);
                const chosen = workspace.color === color;
                return (
                  <button key={name} type="button" aria-pressed={chosen} aria-label={name} title={name} disabled={save.isPending}
                    onClick={() => { if (!chosen) save.mutate({ id: workspace.id, icon: workspace.icon, color }); }}
                    className="grid size-9 place-items-center rounded-md hover:bg-accent aria-pressed:bg-accent">
                    <span className="relative grid place-items-center">
                      <Circle aria-hidden="true" data-tint={color} className={`workspace-tint size-6 text-muted-foreground ${color ? 'fill-current' : ''}`} />
                      {chosen && <Check aria-hidden="true" className={`absolute size-4 ${color ? 'text-background' : ''}`} />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>}
      </DialogContent>
    </Dialog>
  );
}
