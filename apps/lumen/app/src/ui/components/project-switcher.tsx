import { useQuery } from '@tanstack/react-query';
import { Check, Folder, FlaskConical, Layers, Settings } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { type KeyboardEvent, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { useSamePage } from '../lib/same-page';
import { useSettingsNavigation } from '../settings-navigation';
import { samplesQuery } from '../samples-api';
import { openSamples } from '../samples-open';
import { projectHref, workspacesQuery } from './project-settings';
import { WorkspaceIcon } from './workspace-look';
import { rowInteractive } from './sidebar-parts';

/** Picks the open project from a round button that names it when pointed at. Creating, renaming and deleting live in Settings. */
export function ProjectSwitcher({ compact = false, onNavigate }: { compact?: boolean; onNavigate: () => void }) {
  const { t, errorMessage } = useI18n();
  const settings = useSettingsNavigation();
  const [open, setOpen] = useState(false);
  const [tip, setTip] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [filter, setFilter] = useState('');
  const directory = useQuery(workspacesQuery);
  const samples = Boolean(useQuery({ ...samplesQuery, enabled: open }).data?.packs.length);
  const page = useSamePage();
  const { workspaces = [], current, root } = directory.data ?? {};
  const group = workspaces.find((ws) => ws.projects.some((item) => item.id === current));
  const active = group?.projects.find((item) => item.id === current);
  const query = filter.trim().toLowerCase();
  const visible = workspaces.map((ws) => ({ ...ws, projects: ws.projects.filter((item) => !query || `${ws.name} ${item.name}`.toLowerCase().includes(query)) }))
    .filter((ws) => ws.projects.length);
  const label = [group?.name, active?.name].filter(Boolean).join(' / ');
  // The arrow keys walk the list; Enter in the search opens the first match.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const links = [...event.currentTarget.querySelectorAll<HTMLElement>('a[href]')];
    const at = links.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Enter' && at < 0 && event.target instanceof HTMLInputElement && query) links[0]?.click();
    else if (event.key === 'ArrowDown') (links[at + 1] ?? links[0])?.focus();
    else if (event.key === 'ArrowUp') (at > 0 ? links[at - 1] : event.currentTarget.querySelector<HTMLElement>('input'))?.focus();
    else return;
    event.preventDefault();
  };
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) { setFilter(''); void directory.refetch(); } }}>
      {/* Focus that returns from the closed list would show the name again without being asked. */}
      <Tooltip open={tip && !open} onOpenChange={(next) => setTip(next && Boolean(trigger.current?.matches(':hover, :focus-visible')))}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button ref={trigger} type="button" data-sidebar-action="project" aria-label={label ? `${t('spaces.switch')} · ${label}` : t('spaces.switch')}
              className={`grid size-8 shrink-0 place-content-center rounded-full border bg-card data-[state=open]:bg-accent ${rowInteractive}`}>
              <Layers aria-hidden="true" className="size-4" />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side={compact ? 'right' : 'bottom'}>{label || t('spaces.switch')}</TooltipContent>
      </Tooltip>
      <PopoverContent data-sidebar-floating="" align="start" side={compact ? 'right' : 'bottom'} collisionPadding={8} aria-label={t('spaces.switch')} className="w-72 max-w-[calc(100vw-2rem)] p-0" onKeyDown={onKeyDown}>
        <div className="border-b p-2">
          <Input type="search" className="h-8" placeholder={t('spaces.find')} aria-label={t('spaces.findWhat')} value={filter} onChange={(event) => setFilter(event.target.value)} />
        </div>
        <div className="max-h-[min(24rem,55dvh)] space-y-3 overflow-y-auto p-2">
          {directory.error && <p role="alert" className="p-2 text-sm">{errorMessage(directory.error)}</p>}
          {directory.data && !visible.length && <p className="p-2 text-muted-foreground text-sm">{t('spaces.empty')}</p>}
          {visible.map((ws) => (
            <section key={ws.id} aria-label={ws.name}>
              <h3 className="flex min-w-0 items-center gap-1.5 px-2 pb-1 font-medium text-muted-foreground text-xs"><WorkspaceIcon workspace={ws} className="size-3.5" /><span className="truncate">{ws.name}</span></h3>
              {ws.projects.map((item) => (
                <a key={item.id} href={projectHref(item.id, root, page)} aria-current={item.id === current ? 'page' : undefined}
                  onClick={(event) => { if (item.id === current) { event.preventDefault(); setOpen(false); } }}
                  className={`flex min-w-0 items-center gap-2 rounded-md p-2 text-sm aria-[current=page]:bg-accent ${rowInteractive}`}>
                  <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex-1 truncate">{item.name}</span>
                  {item.sample && <Badge variant="outline" className="font-normal">{t(item.unfinished ? 'samples.badgeHalf' : 'samples.badge')}</Badge>}
                  {item.id === current && <Check aria-hidden="true" className="size-4" />}
                </a>
              ))}
            </section>
          ))}
        </div>
        <div className="border-t p-1">
          {samples && <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => { setOpen(false); onNavigate(); openSamples(); }}><FlaskConical aria-hidden="true" />{t('samples.choose')}</Button>}
          <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => { setOpen(false); onNavigate(); settings.open('projects'); }}><Settings aria-hidden="true" />{t('spaces.manage')}</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** In the rail the button stands at the foot, so the icons above keep their places when the sidebar opens over it. */
export const RailProject = ({ compact, onNavigate }: { compact: boolean; onNavigate: () => void }) =>
  compact && <div className="flex justify-center pb-1"><ProjectSwitcher compact onNavigate={onNavigate} /></div>;
