import { standalone } from '../../standalone';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowRight, Boxes, Cpu, FileUp } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import { SCENARIOS } from '../../guide/scenario-catalog';
import { api } from '../api';
import { setupQuery, type SetupState } from '../guide-api';
import { useI18n } from '../i18n';
import { useInvalidate } from '../queries';
import { settingsQuery } from '../settings-api';
import { useSettingsNavigation } from '../settings-navigation';
import { BuiltinModelSetup } from './builtin-model-setup';
import { DatasetDialog } from './dataset-dialog';
import { DocumentationLink } from './documentation-link';

export function Onboarding({ open, initial, onClose, onTour }: {
  open: boolean; initial?: SetupState; onClose: () => void; onTour: (id: string, collection: string) => void;
}) {
  const { t, language, errorMessage } = useI18n();
  const settings = useSettingsNavigation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const invalidate = useInvalidate();
  const values = useQuery(settingsQuery).data?.values;
  const [step, setStep] = useState<'start' | 'ai' | 'finish'>(initial?.collection ? 'ai' : 'start');
  const [scenario, select] = useState<string | undefined>(initial?.scenario ?? undefined);
  const [blank, setBlank] = useState(false);
  const [target, setTarget] = useState<string | undefined>(initial?.collection ?? undefined);
  const finish = useMutation({
    mutationFn: () => api<SetupState>('/api/guide/setup', { method: 'POST' }),
    onSuccess: (value) => client.setQueryData(setupQuery.queryKey, value),
  });
  const create = useMutation({
    mutationFn: () => api<{ collectionId: string }>('/api/guide/scenario', { method: 'POST', body: { id: scenario, locale: language } }),
    onSuccess: (value) => {
      setTarget(value.collectionId);
      void invalidate();
      void client.invalidateQueries({ queryKey: setupQuery.queryKey });
      setStep('ai');
    },
  });
  function dismiss() {
    finish.mutate();
    onClose();
  }
  return (
    <Dialog open={open} onOpenChange={(value) => !value && dismiss()}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-2xl" showCloseButton={false}>
        <DialogTitle>{t(`guide.onboard.${step}`)}</DialogTitle>
        <DialogDescription>{t(`guide.onboard.${step}Hint`)}</DialogDescription>
        <div className="min-h-0 space-y-3 overflow-auto">
          {step === 'start' && <>
            <div className="grid gap-2 sm:grid-cols-2">
              {SCENARIOS.map((item) => (
                <button type="button" key={item.id} onClick={() => select(item.id)} aria-pressed={scenario === item.id}
                  className={`min-w-0 rounded-lg border p-3 text-left hover:bg-accent ${scenario === item.id ? 'border-info bg-accent' : 'bg-card'}`}>
                  <span className="flex items-center gap-2 font-semibold text-sm"><Boxes className="size-4 shrink-0 text-muted-foreground" />{item.title[language]}</span>
                  <span className="mt-1 block text-muted-foreground text-xs">{item.description[language]}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setBlank(true)}>{t('guide.blank')}</Button>
              <Button variant="outline" size="sm" onClick={() => { dismiss(); void navigate({ to: '/data', search: { add: true } }); }}><FileUp />{t('guide.import')}</Button>
            </div>
            <DatasetDialog open={blank} onOpenChange={setBlank} onCreated={(id) => { setTarget(id); select(undefined); setStep('ai'); }} />
          </>}
          {step === 'ai' && <>
            {!standalone && <div className="rounded-lg border bg-card"><BuiltinModelSetup selected={values?.['embeddings.provider'] === 'builtin'} /></div>}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => { dismiss(); settings.open('local'); }}><Cpu />{t('settings.tab.local')}</Button>
              <Button variant="outline" size="sm" onClick={() => { dismiss(); settings.open('models'); }}>{t('guide.connectCloud')}</Button>
            </div>
          </>}
          {step === 'finish' && <p className="text-muted-foreground text-sm">{t('guide.finishTip')}</p>}
          {create.error && <p role="alert" className="text-destructive text-sm">{errorMessage(create.error)}</p>}
        </div>
        <DialogFooter>
          <DocumentationLink page="getting-started" />
          <Button variant="ghost" onClick={dismiss}>{t('guide.skip')}</Button>
          {step === 'start' && <Button disabled={!scenario || create.isPending} onClick={() => create.mutate()}>{t('guide.useScenario')}<ArrowRight /></Button>}
          {step === 'ai' && <Button variant="outline" onClick={() => setStep('start')}>{t('guide.back')}</Button>}
          {step === 'ai' && <Button onClick={() => setStep('finish')}>{t('guide.next')}<ArrowRight /></Button>}
          {step === 'finish' && scenario && target && <Button variant="outline" onClick={() => { dismiss(); onTour(scenario, target); }}>
            {t('guide.tour')}
          </Button>}
          {step === 'finish' && <Button onClick={() => {
            dismiss();
            if (target) void navigate({ to: '/c/$collectionId', params: { collectionId: target } });
            else void navigate({ to: '/data' });
            toast.success(t('guide.ready'));
          }}>{t('guide.openData')}<ArrowRight /></Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
