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
import { Label } from '@tuturuuu/ui/label';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useState } from 'react';
import { relationIds } from '../../../domain/fields';
import type { RecordData, StoredRecord } from '../../types';
import { useI18n } from '../../i18n';
import { validRange } from './dates';

export function Editor({
  data,
  tasks,
  busy,
  close,
  save,
  error,
  editing,
}: {
  data: RecordData;
  tasks: StoredRecord[];
  busy: boolean;
  close: () => void;
  save: (data: RecordData) => void;
  error: string;
  editing: boolean;
}) {
  const vi = useI18n().language === 'vi';
  const [title, setTitle] = useState(String(data.title ?? ''));
  const [details, setDetails] = useState(String(data.details ?? ''));
  const [start, setStart] = useState(String(data.start_date));
  const [end, setEnd] = useState(String(data.end_date));
  const [all, setAll] = useState(!data.start_time && !data.end_time);
  const [from, setFrom] = useState(String(data.start_time ?? '09:00'));
  const [to, setTo] = useState(String(data.end_time ?? '10:00'));
  const [links, setLinks] = useState(relationIds(data.tasks));
  const [search, setSearch] = useState('');
  const valid = validRange(start, end, all ? '' : from, all ? '' : to);
  const matches = tasks.filter(
    (t) => !links.includes(t.id) && String(t.data.title).toLowerCase().includes(search.toLowerCase())
  );
  const names = new Map(tasks.map((t) => [t.id, String(t.data.title)]));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editing ? (vi ? 'Sửa sự kiện' : 'Edit event') : vi ? 'Tạo sự kiện' : 'New event'}
          </DialogTitle>
          <DialogDescription>
            {vi ? 'Giờ địa phương · Bao gồm ngày kết thúc' : 'Local time · End date included'}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && title.trim() && !busy)
              save({
                ...data,
                title: title.trim(),
                details,
                start_date: start,
                end_date: end,
                start_time: all ? null : from,
                end_time: all ? null : to,
                tasks: links.join(',') || null,
              });
          }}
        >
          <fieldset disabled={busy} className="grid min-w-0 gap-4">
            <Label className="grid gap-2">
              {vi ? 'Tiêu đề' : 'Title'}
              <Input
                required
                maxLength={2000}
                placeholder={vi ? 'Tên sự kiện' : 'Event title'}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Label>
            <Label>
              <Checkbox checked={all} onCheckedChange={(v) => setAll(v === true)} />
              {vi ? 'Cả ngày' : 'All day'}
            </Label>
            <div className="grid grid-cols-2 gap-3">
              <Label className="grid gap-2">
                {vi ? 'Bắt đầu' : 'Start date'}
                <Input
                  type="date"
                  required
                  placeholder="YYYY-MM-DD"
                  value={start}
                  onChange={(e) => {
                    const date = e.target.value;
                    if (start === end || date > end) setEnd(date);
                    setStart(date);
                  }}
                />
              </Label>
              <Label className="grid gap-2">
                {vi ? 'Kết thúc' : 'End date'}
                <Input
                  type="date"
                  required
                  placeholder="YYYY-MM-DD"
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </Label>
              {!all && (
                <>
                  <Label className="grid gap-2">
                    {vi ? 'Từ' : 'Start time'}
                    <Input
                      type="time"
                      required
                      placeholder="09:00"
                      value={from}
                      onChange={(e) => setFrom(e.target.value)}
                    />
                  </Label>
                  <Label className="grid gap-2">
                    {vi ? 'Đến' : 'End time'}
                    <Input
                      type="time"
                      required
                      placeholder="10:00"
                      value={to}
                      onChange={(e) => setTo(e.target.value)}
                    />
                  </Label>
                </>
              )}
            </div>
            {!valid && (
              <p role="alert" className="text-destructive">
                {vi ? 'Kiểm tra ngày và giờ kết thúc' : 'Check the dates and end time'}
              </p>
            )}
            <Label className="grid gap-2">
              {vi ? 'Chi tiết' : 'Details'}
              <Textarea
                maxLength={20000}
                placeholder={vi ? 'Thêm ghi chú' : 'Add notes'}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
              />
            </Label>
            <Label className="grid gap-2">
              {vi ? 'Công việc liên kết' : 'Linked tasks'}
              <Input
                type="search"
                placeholder={vi ? 'Tìm công việc' : 'Find tasks'}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </Label>
            <div className="grid max-h-36 gap-2 overflow-auto">
              {links.map((id) => (
                <Label key={id}>
                  <Checkbox checked onCheckedChange={() => setLinks(links.filter((x) => x !== id))} />
                  {names.get(id) ?? id}
                </Label>
              ))}
              {matches.slice(0, 50).map((t) => (
                <Label key={t.id}>
                  <Checkbox
                    checked={false}
                    disabled={links.length >= 50}
                    onCheckedChange={() => setLinks([...links, t.id])}
                  />
                  {names.get(t.id)}
                </Label>
              ))}
              {matches.length > 50 && (
                <small>{vi ? 'Tìm để thu hẹp kết quả' : 'Search to narrow results'}</small>
              )}
            </div>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" type="button" onClick={close}>
                {vi ? 'Hủy' : 'Cancel'}
              </Button>
              <Button type="submit" disabled={!valid || !title.trim()}>{vi ? 'Lưu' : 'Save'}</Button>
            </DialogFooter>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
