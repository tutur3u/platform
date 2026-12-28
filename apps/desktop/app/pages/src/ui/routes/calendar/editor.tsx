import { Link, useBlocker } from '@tanstack/react-router';
import { SquareArrowOutUpRight, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { DateInput, TimeInput } from '../../components/date-input';
import { Label } from '@tuturuuu/ui/label';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useState } from 'react';
import { relationIds } from '../../../domain/fields';
import type { RecordData, StoredRecord } from '../../types';
import { useI18n } from '../../i18n';
import { validRange } from './dates';
import { RepeatField } from './repeats';
import { asEdited, sameData } from './snapshot';

export function Editor({
  data,
  name,
  tasks,
  busy,
  close,
  save,
  error,
  one,
  id,
  remove,
}: {
  data: RecordData;
  /** What was typed for a new one before its form opened. */
  name?: string;
  tasks: StoredRecord[];
  busy: boolean;
  close: () => void;
  save: (data: RecordData) => void;
  error: string;
  one?: Parameters<typeof RepeatField>[0]['one'];
  /** The stored event. Absent while a new one is written. */
  id?: string;
  remove: () => void;
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState(name ?? String(data.title ?? ''));
  const [details, setDetails] = useState(String(data.details ?? ''));
  const [start, setStart] = useState(String(data.start_date));
  const [end, setEnd] = useState(String(data.end_date));
  const [all, setAll] = useState(!data.start_time && !data.end_time);
  const [from, setFrom] = useState(String(data.start_time ?? '09:00'));
  const [to, setTo] = useState(String(data.end_time ?? '10:00'));
  const [repeat, setRepeat] = useState(String(data.repeat ?? ''));
  const [links, setLinks] = useState(relationIds(data.tasks));
  const [search, setSearch] = useState('');
  const valid = validRange(start, end, all ? '' : from, all ? '' : to);
  const matches = tasks.filter(
    (task) => !links.includes(task.id) && String(task.data.title).toLowerCase().includes(search.toLowerCase())
  );
  const names = new Map(tasks.map((task) => [task.id, String(task.data.title)]));
  const next: RecordData = {
    ...data,
    title: title.trim(),
    details,
    start_date: start,
    end_date: end,
    start_time: all ? null : from,
    end_time: all ? null : to,
    tasks: links.join(',') || null,
    ...((repeat || data.repeat) && { repeat: repeat || null }),
  };
  // An empty field can be stored as nothing at all.
  const unchanged = sameData(asEdited(data), next);
  /** Set once someone tried to leave with changes: they say what happens to them. */
  const [asked, setAsked] = useState(false);
  useBlocker({
    shouldBlockFn: () => {
      if (!unchanged) setAsked(true);
      return !unchanged;
    },
    enableBeforeUnload: !unchanged,
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open || busy) return;
        // Escape, or a click beside the editor, must not throw away what was typed.
        if (unchanged) close();
        else setAsked(true);
      }}
    >
      <DialogContent data-asks="" className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {id ? t('cal.edit') : t('cal.new')}
          </DialogTitle>
          <DialogDescription>
            {t('cal.local')}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && title.trim() && !busy)
              save(next);
          }}
        >
          <fieldset disabled={busy} className="grid min-w-0 gap-4">
            <Label className="grid gap-2">
              {t('cal.title')}
              <Input
                required
                maxLength={2000}
                placeholder={t('cal.titleHint')}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Label>
            <Label>
              <Checkbox checked={all} onCheckedChange={(v) => setAll(v === true)} />
              {t('cal.allDay')}
            </Label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Label className="grid gap-2">
                {t('cal.start')}
                <DateInput
                  aria-label={t('cal.start')}
                  required
                  value={start}
                  onChange={(date) => {
                    if (start === end || date > end) setEnd(date);
                    setStart(date);
                  }}
                />
              </Label>
              <Label className="grid gap-2">
                {t('cal.end')}
                <DateInput
                  aria-label={t('cal.end')}
                  required
                  value={end}
                  onChange={setEnd}
                />
              </Label>
              {!all && (
                <>
                  <Label className="grid gap-2">
                    {t('cal.from')}
                    <TimeInput
                      aria-label={t('cal.from')}
                      required
                      value={from}
                      onChange={setFrom}
                    />
                  </Label>
                  <Label className="grid gap-2">
                    {t('cal.to')}
                    <TimeInput
                      aria-label={t('cal.to')}
                      required
                      value={to}
                      onChange={setTo}
                    />
                  </Label>
                </>
              )}
            </div>
            {!valid && (
              <p role="alert" className="text-destructive">
                {t('cal.range')}
              </p>
            )}
            <RepeatField value={repeat} day={start} busy={busy} one={one} onChange={setRepeat} />
            <Label className="grid gap-2">
              {t('cal.details')}
              <Textarea
                maxLength={20000}
                placeholder={t('cal.detailsHint')}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
              />
            </Label>
            <Label className="grid gap-2">
              {t('cal.linked')}
              <Input
                type="search"
                placeholder={t('app.find')} aria-label={t('cal.find')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </Label>
            <div className="grid max-h-36 gap-2 overflow-auto">
              {links.map((id) => (
                <Label key={id}>
                  <Checkbox checked onCheckedChange={() => setLinks(links.filter((x) => x !== id))} />
                  {names.get(id) ?? t('task.gone')}
                </Label>
              ))}
              {matches.slice(0, 50).map((task) => (
                <Label key={task.id}>
                  <Checkbox
                    checked={false}
                    disabled={links.length >= 50}
                    onCheckedChange={() => setLinks([...links, task.id])}
                  />
                  {names.get(task.id)}
                </Label>
              ))}
              {matches.length > 50 && (
                <small>{t('cal.narrow')}</small>
              )}
            </div>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            {asked && !unchanged && <p role="alert" className="text-sm">{t('cal.unsaved')}</p>}
            <DialogFooter>
              {id && <div className="flex flex-wrap gap-2 sm:mr-auto">
                <Button type="button" variant="ghost" onClick={remove}><Trash2 aria-hidden="true" />{t('app.delete')}</Button>
                {/* Only while nothing typed here would be lost. */}
                {unchanged && <Button asChild variant="ghost">
                  <Link to="/c/$collectionId" params={{ collectionId: 'default-events' }} search={{ record: id }}><SquareArrowOutUpRight aria-hidden="true" />{t('daily.open')}</Link>
                </Button>}
              </div>}
              <Button variant="outline" type="button" onClick={close}>
                {t(unchanged ? 'app.cancel' : 'record.discard')}
              </Button>
              <Button type="submit" disabled={!valid || !title.trim()}>{t('app.save')}</Button>
            </DialogFooter>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
