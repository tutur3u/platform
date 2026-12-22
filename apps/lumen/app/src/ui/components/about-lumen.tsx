import { useI18n } from '../i18n';
import { TuturuuuLogo } from './tuturuuu-logo';

export function AboutLumen() {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3">
      <a href="https://tuturuuu.com" target="_blank" rel="noreferrer" title="Tuturuuu">
        <TuturuuuLogo className="size-10 rounded-md" label="Tuturuuu" />
      </a>
      <div className="min-w-0 space-y-0.5">
        <p className="font-semibold text-sm">{t('guide.researchProject')}</p>
        <p className="text-muted-foreground text-sm">Võ Hoàng Phúc, Founder &amp; CEO, Tuturuuu</p>
      </div>
    </div>
  );
}
