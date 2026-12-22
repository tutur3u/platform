import { useQuery } from '@tanstack/react-query';
import { BookOpen } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { WIKI_URL } from '../data-api';
import { useI18n } from '../i18n';
import { metaQuery } from '../queries';

export function DocumentationLink({ page, iconOnly, className }: { page?: string; iconOnly?: boolean; className?: string }) {
  const { t, language } = useI18n();
  const metadata = useQuery(metaQuery);
  if (!metadata.data?.features.includes('wiki')) return null;
  const url = page ? `${WIKI_URL}/${language}/${page}` : WIKI_URL;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button asChild size={iconOnly ? 'icon' : 'sm'} variant="ghost" className={className}>
          <a href={url} rel="noreferrer" target="_blank" aria-label={t('guide.docs')}>
            <BookOpen aria-hidden="true" />{!iconOnly && t('guide.docs')}
          </a>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t('guide.docs')}</TooltipContent>
    </Tooltip>
  );
}
