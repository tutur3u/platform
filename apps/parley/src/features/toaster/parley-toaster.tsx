import { Toaster } from '@tuturuuu/ui/sonner';
import enMessages from '../../../messages/en.json';
import viMessages from '../../../messages/vi.json';

/**
 * Names the toast region and each close button in the page's locale. The root
 * layout renders the toaster outside the message provider, so the labels come
 * from the bundle directly.
 */
export function ParleyToaster({ locale }: { locale: string }) {
  const { close, region } = (locale === 'vi' ? viMessages : enMessages).meet
    .toaster;
  return (
    <Toaster
      containerAriaLabel={region}
      toastOptions={{ closeButtonAriaLabel: close }}
    />
  );
}
