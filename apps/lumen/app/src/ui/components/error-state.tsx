import { Button } from '@tuturuuu/ui/button';
import { useI18n } from '../i18n';

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t, errorMessage } = useI18n();
  return (
    <div className="flex h-full items-center justify-center p-6" role="alert">
      <div className="max-w-md space-y-4 text-center">
        <h1 className="font-semibold text-2xl">Lumen</h1>
        <p className="text-muted-foreground">{errorMessage(error)}</p>
        <Button onClick={onRetry}>{t('app.retry')}</Button>
      </div>
    </div>
  );
}
