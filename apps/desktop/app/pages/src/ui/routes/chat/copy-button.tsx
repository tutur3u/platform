import { Check, Copy } from '@tuturuuu/icons/lucide';
import { toast } from '@tuturuuu/ui/sonner';
import { type ComponentProps, useEffect, useState } from 'react';
import { useI18n } from '../../i18n';
import { copyText } from '../../lib/clipboard';

export const IconButton = ({
  name,
  className = '',
  ...props
}: ComponentProps<'button'> & { name: string }) => (
  <button
    type="button"
    aria-label={name}
    title={name}
    className={`chat-icon ${className}`}
    {...props}
  />
);

export function CopyButton({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const { t } = useI18n();
  const [isDone, setDone] = useState(false);
  useEffect(() => {
    if (!isDone) return;
    const timer = setTimeout(() => setDone(false), 1_500);
    return () => clearTimeout(timer);
  }, [isDone]);
  const Icon = isDone ? Check : Copy;
  return (
    <IconButton
      name={t(isDone ? 'chat.app.copied' : 'chat.app.copy')}
      className={className}
      onClick={() =>
        void copyText(text).then((isCopied) => {
          setDone(isCopied);
          if (!isCopied) toast.error(t('chat.app.copyFailed'));
        })
      }
    >
      <Icon aria-hidden="true" />
    </IconButton>
  );
}
