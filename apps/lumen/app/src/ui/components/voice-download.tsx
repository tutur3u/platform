import { Download } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { useI18n } from '../i18n';
import { useLocalSpeech } from '../voice-local-api';
import { saveVoicePreferences } from '../voice-preferences';
import type { SpeechModelId } from '../../voice/local-catalog';
import { ChoiceRows } from './choice-rows';
import { filesize, LocalJobProgress } from './local-job-progress';

/** Asks before anything is downloaded, with each model's size. Google stands beside it as a choice of its own. */
export function VoiceDownload({ chosen, onChoose, onGoogle }: { chosen: SpeechModelId; onChoose: (model: SpeechModelId) => void; onGoogle: () => void }) {
  const { t, language } = useI18n();
  const { status, download, cancel } = useLocalSpeech();
  const models = status.data?.models ?? [];
  const model = models.find((item) => item.id === chosen);
  const job = status.data?.job;
  const busy = job?.state === 'working' || download.isPending;
  if (!model) return null;
  const size = filesize(model.bytes, language);
  return (
    <div className="grid gap-4">
      <p className="text-sm">{t('voice.needsModel')}</p>
      <div className="overflow-hidden rounded-lg border">
        <ChoiceRows label={t('voice.model')} value={chosen} disabled={busy} onChange={(id) => { saveVoicePreferences({ dictation: id }); onChoose(id); }}
          choices={models.map((item) => ({
            value: item.id, title: item.name, hint: t(`voice.modelHint.${item.id}`),
            end: <span className="text-muted-foreground text-sm tabular-nums">{filesize(item.bytes, language)}</span>,
          }))} />
      </div>
      <LocalJobProgress name={model.name} job={job?.state === 'done' ? undefined : job} onCancel={() => cancel.mutate()} cancelling={cancel.isPending}
        onRetry={() => { cancel.reset(); download.mutate(model.id); }} error={download.error ?? cancel.error ?? status.error} />
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onGoogle}>{t('voice.useGoogleOnce')}</Button>
        <Button disabled={busy} onClick={() => download.mutate(model.id)}><Download aria-hidden="true" />{t('voice.downloadSize', { size })}</Button>
      </DialogFooter>
    </div>
  );
}
