import { Image } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';

export default function DownloadAsPNG({ onClick }: { onClick?: () => void }) {
  const t = useTranslations('common');
  const label = t('download');

  return (
    <Button
      variant="outline"
      onClick={onClick}
      disabled={!onClick}
      aria-label={label}
    >
      <Image />
      <span className="hidden sm:inline">{label}</span>
    </Button>
  );
}
