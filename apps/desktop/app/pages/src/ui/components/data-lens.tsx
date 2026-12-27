import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Focus, Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogFooter } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { toast } from '@tuturuuu/ui/sonner';
import { useId, useState } from 'react';
import type { Lens } from '../../data/history-types';
import { api } from '../api';
import { collectionLensQuery, lensesQuery } from '../data-api';
import { useI18n } from '../i18n';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const PRESETS = ['personal', 'sales', 'recruiting', 'research', 'education', 'projects'] as const;

export function useLensName() {
  const { t } = useI18n();
  return (lens: Lens) => {
    const id = PRESETS.find((item) => item === lens.id);
    return id ? t(`lens.${id}`) : lens.name;
  };
}

export function LensSelect({ value, change, disabled }: { value?: string; change: (id: string) => void; disabled?: boolean }) {
  const { t } = useI18n();
  const name = useLensName();
  const lenses = useQuery(lensesQuery);
  return (
    <Select value={value} onValueChange={change} disabled={disabled}>
      <SelectTrigger className="w-36" aria-label={t('lens.label')}><SelectValue placeholder={t('lens.label')} /></SelectTrigger>
      <SelectContent>{lenses.data?.map((item) => <SelectItem key={item.id} value={item.id}>{name(item)}</SelectItem>)}</SelectContent>
    </Select>
  );
}

export function DatasetLens({ id }: { id: string }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const lensName = useLensName();
  const lens = useQuery(collectionLensQuery(id));
  const [open, setOpen] = useState(false);
  const assign = useMutation({
    mutationFn: (value: string) => api<Lens>(`/api/collections/${id}/lens`, { method: 'PUT', body: { id: value } }),
    onSuccess: (value) => {
      client.setQueryData(collectionLensQuery(id).queryKey, value);
      void client.invalidateQueries({ queryKey: ['record-history'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <div className="flex items-center gap-1">
      <LensSelect value={lens.data?.id} change={(value) => assign.mutate(value)} disabled={assign.isPending} />
      <Button variant="ghost" size="icon" className="size-8" aria-label={t('lens.manage')} title={t('lens.manage')} onClick={() => setOpen(true)}><Focus /></Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-auto" aria-describedby={undefined}>
          <DialogTitle>{t('lens.manage')}</DialogTitle>
          {open && <LensEditor key={lens.data?.id ?? ''} initial={lens.data} defaultName={lens.data && lensName(lens.data)} choose={(value) => {
            assign.mutate(value.id);
            setOpen(false);
          }} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LensEditor({ initial, defaultName, choose }: { initial?: Lens; defaultName?: string; choose: (lens: Lens) => void }) {
  const { t, errorMessage } = useI18n();
  const ids = useId();
  const client = useQueryClient();
  const [id, setId] = useState(initial && !PRESETS.some((item) => item === initial.id) ? initial.id : undefined);
  const [name, setName] = useState(defaultName ?? '');
  const [goal, setGoal] = useState(initial?.goal ?? '');
  const [important, setImportant] = useState(initial?.important.join(', ') ?? '');
  const [vocabulary, setVocabulary] = useState(initial?.vocabulary.join(', ') ?? '');
  const [aliases, setAliases] = useState(Object.entries(initial?.labels ?? {}).map(([key, value]) => `${key} = ${value}`).join('\n'));
  const [halfLife, setHalfLife] = useState(initial?.halfLifeDays?.toString() ?? '');
  const items = (value: string) => value.split(',').map((item) => item.trim()).filter(Boolean);
  const entries = aliases.split(/\r?\n/).flatMap((line) => {
    const match = /^([a-z][a-z0-9_]{0,39})\s*=\s*(.{1,90})$/.exec(line.trim());
    return match ? [[match[1]!, match[2]!.trim()] as const] : [];
  });
  const invalidAliases = entries.length !== aliases.split(/\r?\n/).filter((line) => line.trim()).length;
  const save = useMutation({
    mutationFn: () => api<Lens>('/api/data/lenses', { method: 'POST', body: {
      id, name, goal, important: items(important), labels: Object.fromEntries(entries), vocabulary: items(vocabulary), halfLifeDays: halfLife ? Number(halfLife) : null,
    } }),
    onSuccess: (lens) => { void client.invalidateQueries({ queryKey: lensesQuery.queryKey }); choose(lens); },
  });
  return (
    <form className="space-y-3" noValidate onSubmit={(event) => { event.preventDefault(); if (!invalidAliases) save.mutate(); }}>
      <Label htmlFor={`${ids}-name`}>{t('lens.name')}</Label>
      <Input id={`${ids}-name`} placeholder={t('hint.lens')} value={name} onChange={(event) => setName(event.target.value)} maxLength={90} />
      <Label htmlFor={`${ids}-goal`}>{t('lens.goal')}</Label>
      <Textarea id={`${ids}-goal`} placeholder={t('hint.lensGoal')} value={goal} onChange={(event) => setGoal(event.target.value)} maxLength={600} />
      <Label htmlFor={`${ids}-important`}>{t('lens.important')}</Label>
      <Input id={`${ids}-important`} placeholder={t('hint.lensImportant')} value={important} onChange={(event) => setImportant(event.target.value)} />
      <Label htmlFor={`${ids}-vocabulary`}>{t('lens.vocabulary')}</Label>
      <Input id={`${ids}-vocabulary`} placeholder={t('hint.lensVocabulary')} value={vocabulary} onChange={(event) => setVocabulary(event.target.value)} />
      <Label htmlFor={`${ids}-labels`}>{t('lens.fieldLabels')}</Label>
      <Textarea id={`${ids}-labels`} rows={3} value={aliases} onChange={(event) => setAliases(event.target.value)}
        placeholder={t('lens.fieldLabelsHint')} aria-invalid={invalidAliases} />
      {invalidAliases && <p className="text-destructive text-xs" role="alert">{t('lens.fieldLabelsHint')}</p>}
      <Label htmlFor={`${ids}-stale`}>{t('lens.halfLife')}</Label>
      <Input id={`${ids}-stale`} placeholder={t('hint.lensDays')} type="number" min={1} value={halfLife} onChange={(event) => setHalfLife(event.target.value)} />
      {save.error && <p role="alert" className="text-destructive text-sm">{errorMessage(save.error)}</p>}
      <DialogFooter>
        {id && <Button variant="outline" type="button" onClick={() => { setId(undefined); setName(''); }}><Plus />{t('lens.new')}</Button>}
        <Button type="submit" disabled={!name.trim() || !goal.trim() || invalidAliases || save.isPending}>{t('app.save')}</Button>
      </DialogFooter>
    </form>
  );
}
