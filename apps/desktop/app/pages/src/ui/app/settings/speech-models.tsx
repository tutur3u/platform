import { Download, Trash2, X } from '@tuturuuu/icons/lucide';
import { filesize } from '../../components/local-job-progress';
import { SettingsSection } from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { dictationWords, useSpeechModel } from '../../routes/chat/dictation';
import { IconButton, LocalRow } from './local-row';

/** The models that write down speech on this Mac. Nothing stands here where none can run. */
export function SpeechModels() {
  const { t, language } = useI18n();
  const { data, problem, download, cancel, remove } = useSpeechModel();
  if (!data?.isSupported) return null;
  const { download: work } = data;
  return (
    <SettingsSection id="dictation" title={t('dictation.title')}>
      {data.models.map(({ id, name, sizeBytes, isHere }) => {
        const isWorking = work.state === 'working' && work.model === id;
        const failed =
          work.state === 'failed' && work.model === id
            ? dictationWords(work.code ?? '')
            : undefined;
        const size = filesize(sizeBytes, language);
        const status = isWorking
          ? t('localModels.of', {
              done: filesize(work.completed ?? 0, language),
              all: size,
            })
          : id === data.model
            ? `${size} · ${t('dictation.used')}`
            : size;
        return (
          <LocalRow
            key={id}
            name={name}
            status={failed ? t(failed) : status}
            isProblem={failed !== undefined}
          >
            {isWorking ? (
              <IconButton label={t('dictation.stopGetting')} onClick={cancel}>
                <X aria-hidden="true" />
              </IconButton>
            ) : isHere ? (
              <IconButton
                label={t('dictation.remove', { model: name })}
                onClick={() => remove(id)}
              >
                <Trash2 aria-hidden="true" />
              </IconButton>
            ) : (
              <IconButton
                label={t('dictation.get', { model: name })}
                isBusy={work.state === 'working'}
                onClick={() => download(id)}
              >
                <Download aria-hidden="true" />
              </IconButton>
            )}
          </LocalRow>
        );
      })}
      <p
        role={problem ? 'alert' : undefined}
        className={`px-4 py-3 text-sm md:px-5 ${problem ? 'text-destructive' : 'text-muted-foreground'}`}
      >
        {t(problem ?? 'dictation.about')}
      </p>
    </SettingsSection>
  );
}
