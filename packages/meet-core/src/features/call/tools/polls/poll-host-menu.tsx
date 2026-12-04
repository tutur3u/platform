'use client';

import {
  Archive,
  ArchiveRestore,
  Download,
  Ellipsis,
  Sparkles,
  Trash2,
  Vote,
} from '@tuturuuu/icons';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { MiraAdultNotice } from '../../../live-assistant/mira-adult-notice';
import { pollExportUrl } from '../../lib/polls-client';
import { useActivityModalOpen } from '../../stage-layout/activity-pane-context';

/**
 * A host's secondary poll actions: Mira summary, exports, archive and
 * delete. Delete asks in a dialog first, since it removes every response;
 * so does archiving a running poll, since it closes the poll.
 */
export function PollHostMenu({
  meetingId,
  pollId,
  question,
  launched,
  busy,
  live = false,
  archived = false,
  onVote,
  onSummarize,
  onArchive,
  onUnarchive,
  onDelete,
}: {
  meetingId: string;
  pollId: string;
  question: string;
  launched: boolean;
  busy: boolean;
  /** The poll is taking responses, so archiving closes it first. */
  live?: boolean;
  archived?: boolean;
  /** Opens the host's own ballot while the poll runs. */
  onVote?: () => void;
  onSummarize: () => void;
  onArchive?: () => void;
  onUnarchive?: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations('meet.call.polls');
  const noticeId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState<'delete' | 'archive' | null>(
    null
  );
  // A hidden pane must not keep a portal open over another activity.
  const menuVisible = useActivityModalOpen(menuOpen);
  if (menuOpen && !menuVisible) setMenuOpen(false);
  const dialogOpen = useActivityModalOpen(confirming !== null);
  // Shared menu items keep the menu open, so each action closes it.
  const choose = (run: () => void) => () => {
    setMenuOpen(false);
    run();
  };
  return (
    <>
      <DropdownMenu open={menuVisible} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={t('more_actions', { question })}
            title={t('more_actions', { question })}
            // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
            className="size-8 shrink-0 rounded-full pointer-coarse:size-11"
          >
            <Ellipsis className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-60"
          onCloseAutoFocus={(event) => {
            if (confirming) event.preventDefault();
          }}
        >
          {onVote && (
            <>
              <DropdownMenuItem disabled={busy} onSelect={choose(onVote)}>
                <Vote className="size-4" />
                {t('vote_too')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {launched && (
            <>
              <DropdownMenuItem
                disabled={busy}
                aria-describedby={noticeId}
                onSelect={choose(onSummarize)}
              >
                <Sparkles className="size-4" />
                {t('mira_summarize')}
              </DropdownMenuItem>
              {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
              <DropdownMenuLabel className="pt-0 font-normal">
                <MiraAdultNotice id={noticeId} />
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
            </>
          )}
          {(['csv', 'json'] as const).map((format) => (
            <DropdownMenuItem
              key={format}
              asChild
              onSelect={() => setMenuOpen(false)}
            >
              <a download href={pollExportUrl(meetingId, pollId, format)}>
                <Download className="size-4" />
                {t(`export_${format}`)}
              </a>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          {archived && onUnarchive && (
            <DropdownMenuItem disabled={busy} onSelect={choose(onUnarchive)}>
              <ArchiveRestore className="size-4" />
              {t('unarchive')}
            </DropdownMenuItem>
          )}
          {!archived && onArchive && (
            <DropdownMenuItem
              disabled={busy}
              onSelect={choose(() =>
                live ? setConfirming('archive') : onArchive()
              )}
            >
              <Archive className="size-4" />
              {t('archive')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            variant="destructive"
            disabled={busy}
            onSelect={choose(() => setConfirming('delete'))}
          >
            <Trash2 className="size-4" />
            {t('delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
      >
        <AlertDialogContent>
          {confirming === 'archive' ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('archive_live_title')}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t('archive_live_description')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                <AlertDialogAction onClick={onArchive}>
                  <Archive className="size-4" />
                  {t('archive_live_confirm')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('delete_title')}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t('delete_description')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={onDelete}>
                  <Trash2 className="size-4" />
                  {t('delete')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
