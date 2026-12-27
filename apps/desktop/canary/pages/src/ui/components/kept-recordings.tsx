import { useQuery } from '@tanstack/react-query';
import { Download, Pause, Play, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { SWITCHES } from '../../switches';
import { KEEP_DAYS, type KeepDays, type KeptSound } from '../../voice/types';
import { useI18n } from '../i18n';
import { downloadBlob } from '../lib/download';
import { keptPlayer, useKeptPlaying } from '../lib/kept-player';
import { keptFile, keptQuery, type Removal, useKeepDays, useRemoveKept } from '../voice-kept-api';
import { DateText } from './date-text';
import './kept-recordings.css';
import { filesize } from './local-job-progress';
import { SettingsRow } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { NamedSlider } from './named-slider';
import { clock } from './voice-parts';

/** The file name says when it was recorded. */
const fileName = (at: number) => {
  const two = (value: number) => String(value).padStart(2, '0');
  const day = new Date(at);
  return `Lumen ${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())} ${two(day.getHours())}.${two(day.getMinutes())}.wav`;
};

/** Plays one recording. The rest appears once it plays, or always with `whole`. */
function KeptRow({ sound, whole = false }: { sound: KeptSound; whole?: boolean }) {
  const { t, errorMessage } = useI18n();
  const playing = useKeptPlaying(sound.id);
  const [at, setAt] = useState(0);
  /** Where the handle is while somebody moves it. The sound follows when it is let go. */
  const [moved, setMoved] = useState<number>();
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const running = playing && playing.state !== 'failed';
  useEffect(() => {
    if (!running) { setAt(0); return; }
    const timer = setInterval(() => setAt(keptPlayer.at), 250);
    return () => clearInterval(timer);
  }, [running]);
  // Nothing goes on playing that nobody can stop.
  useEffect(() => () => { if (keptPlayer.current()?.id === sound.id) keptPlayer.stop(); }, [sound.id]);
  const seconds = running ? playing.seconds : sound.seconds;
  const going = playing?.state === 'playing' || playing?.state === 'preparing';
  const label = t(going ? 'kept.pause' : 'kept.play');
  const open = whole || Boolean(playing);
  const save = async () => {
    setSaving(true);
    try {
      const { file, seconds: saved, damaged } = await keptFile(sound);
      downloadBlob(fileName(sound.at), file);
      if (damaged) toast.warning(t('kept.damaged', { time: clock(saved) }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <div className="kept-sound" role="group" aria-label={t('kept.one')} data-open={open || undefined}>
        <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={label} title={label}
          onClick={() => {
            if (going) keptPlayer.pause();
            else if (playing?.state === 'paused') keptPlayer.resume();
            else keptPlayer.play(sound.id, sound.seconds);
          }}>{going ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}</Button>
        {open && <NamedSlider max={Math.max(1, Math.round(seconds))} step={1} value={Math.round(moved ?? at)} disabled={!running} label={t('kept.position')} text={clock(moved ?? at)}
          onChange={setMoved} onDone={(to) => { setMoved(undefined); setAt(to); keptPlayer.seek(to); }} />}
        <span className="kept-sound-time">{running ? `${clock(moved ?? at)} / ${clock(seconds)}` : clock(seconds)}</span>
        {open && <>
          <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" disabled={saving} aria-label={t('kept.save')} title={t('kept.save')} onClick={() => void save()}><Download aria-hidden="true" /></Button>
          <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={t('kept.delete')} title={t('kept.delete')} onClick={() => setAsking(true)}><Trash2 aria-hidden="true" /></Button>
        </>}
      </div>
      {running && playing.damaged && <p role="status" className="text-muted-foreground text-sm">{t('kept.damaged', { time: clock(seconds) })}</p>}
      {playing?.state === 'failed' && <p role="alert" className="text-destructive text-sm">{errorMessage(playing.error)}</p>}
      <RemoveDialog open={asking} what={{ id: sound.id }} title={t('kept.deleteOne')} body={t('kept.deleteOneBody')} close={() => setAsking(false)} />
    </>
  );
}

function RemoveDialog({ open, what, title, body, close }: { open: boolean; what: Removal; title: string; body: string; close: () => void }) {
  const { t, errorMessage } = useI18n();
  const remove = useRemoveKept();
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{body}</DialogDescription>
        <DialogFooter>
          <Button variant="outline" onClick={close}>{t('app.cancel')}</Button>
          <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(what, { onSuccess: close, onError: (error) => toast.error(errorMessage(error)) })}>{t('app.delete')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Under a message that was dictated on this Mac. */
export function MessageRecordings({ turn }: { turn: string }) {
  const { data } = useQuery({ ...keptQuery, enabled: SWITCHES.voiceKeep, select: ({ recordings }) => recordings?.filter((item) => item.turn === turn) });
  if (!data?.length || !SWITCHES.voiceKeep) return null;
  return <div className="kept-message">{data.map((sound) => <KeptRow key={sound.id} sound={sound} />)}</div>;
}

/** The recordings of a chat that is about to be deleted. */
export function useChatRecordings(chat: string, enabled: boolean) {
  const { data, isLoading } = useQuery({ ...keptQuery, enabled: enabled && SWITCHES.voiceKeep });
  // Without the list Lumen says after deleting that some may still be here.
  return !SWITCHES.voiceKeep ? { sounds: [], looking: false, unread: false } : { sounds: data?.recordings?.filter((item) => item.chat === chat) ?? [], looking: isLoading, unread: Boolean(data?.unread) };
}

const FEW = 5;
const FOREVER = 'forever';

/** Settings, Chat, Dictation: what stays on this Mac, for how long, and how to be rid of it. */
export const KeptRecordings = () => SWITCHES.voiceKeep ? <Kept /> : null;

function Kept() {
  const { t, language, errorMessage } = useI18n();
  const { data } = useQuery(keptQuery);
  const keep = useKeepDays();
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState(false);
  const [shorter, setShorter] = useState<KeepDays>();
  if (!data?.recordings) return null;
  const { recordings, waiting = [], bytes, days, unread } = data;
  const count = recordings.length + waiting.length;
  const change = (next: KeepDays | null) => keep.mutate(next, { onSuccess: () => setShorter(undefined), onError: (error) => toast.error(errorMessage(error)) });
  const old = (next: KeepDays) => next === 0 ? count : recordings.filter(({ at }) => at < Date.now() - next * 86_400_000).length;
  return (
    <>
      <SettingsRow label={t('kept.title')} hint={t('kept.hint')}>
        <Select value={days === null ? FOREVER : String(days)} disabled={keep.isPending} onValueChange={(value) => {
          const next = value === FOREVER ? null : KEEP_DAYS.find((item) => String(item) === value)!;
          // Shorter can delete some at once, so that is asked first.
          if (next !== null && old(next)) setShorter(next);
          else change(next);
        }}>
          <SelectTrigger className="w-full sm:w-52" aria-label={t('kept.title')}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={FOREVER}>{t('kept.forever')}</SelectItem>
            {[...KEEP_DAYS].reverse().map((value) => <SelectItem key={value} value={String(value)}>{value ? t('kept.days', { n: value }) : t('kept.none')}</SelectItem>)}
          </SelectContent>
        </Select>
      </SettingsRow>
      {unread && <p role="alert" className="px-4 pt-3 text-sm md:px-5">{t('kept.unread')}</p>}
      {count > 0 && (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 md:px-5">
            <p className="text-muted-foreground text-sm">{t('kept.space', { n: count, size: filesize(bytes, language) })}</p>
            <Button variant="outline" size="sm" onClick={() => setAsking(true)}><Trash2 aria-hidden="true" />{t('kept.deleteAll')}</Button>
          </div>
          {waiting.length > 0 && <p className="text-muted-foreground px-4 pt-3 text-sm md:px-5">{t('kept.waiting', { n: waiting.length })} <Link className="underline underline-offset-4" to="/chat" search={{}}>{t('kept.waitingOpen')}</Link></p>}
          <ul className="kept-list" aria-label={t('kept.title')}>
            {(all ? recordings : recordings.slice(0, FEW)).map((sound) => (
              <li key={sound.id}>
                <p className="text-sm"><DateText value={sound.at} clock="minutes" />{sound.chat && <> · <Link className="underline underline-offset-4" to="/chat" search={{ thread: sound.chat }}>{t('kept.openChat')}</Link></>}</p>
                <KeptRow sound={sound} whole />
              </li>
            ))}
          </ul>
          {!all && recordings.length > FEW && <div className="px-4 pb-3 md:px-5"><Button variant="ghost" size="sm" onClick={() => setAll(true)}>{t('kept.showAll', { n: recordings.length })}</Button></div>}
        </div>
      )}
      <RemoveDialog open={asking} what={{ all: true }} title={t('kept.deleteAllTitle')} body={t('kept.deleteAllBody', { n: count })} close={() => setAsking(false)} />
      <Dialog open={shorter !== undefined} onOpenChange={(open) => !open && setShorter(undefined)}>
        <DialogContent>
          <DialogTitle>{t(shorter === 0 ? 'kept.noneTitle' : 'kept.shorterTitle')}</DialogTitle>
          <DialogDescription>{t('kept.shorterBody', { n: shorter === undefined ? 0 : old(shorter) })}</DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShorter(undefined)}>{t('app.cancel')}</Button>
            <Button variant="destructive" disabled={keep.isPending} onClick={() => change(shorter!)}>{t('app.delete')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
