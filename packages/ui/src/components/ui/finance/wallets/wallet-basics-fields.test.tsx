import { render, screen } from '@testing-library/react';
import { Form } from '@tuturuuu/ui/form';
import { useForm } from '@tuturuuu/ui/hooks/use-form';
import { describe, expect, it, vi } from 'vitest';
import type { WalletFormValues } from './form';
import { WalletBasicsFields } from './wallet-basics-fields';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

function BasicsHarness() {
  const form = useForm<WalletFormValues>({
    defaultValues: {
      currency: 'VND',
      description: '',
      icon: null,
      image_src: null,
      name: '',
      type: 'STANDARD',
    },
  });

  return (
    <Form {...form}>
      <WalletBasicsFields form={form} loading={false} />
    </Form>
  );
}

describe('WalletBasicsFields', () => {
  it('keeps the icon picker and the wallet name input on one top-aligned row of equal height', () => {
    render(<BasicsHarness />);

    const iconTrigger = screen.getByRole('button', {
      name: 'wallet-data-table.select_icon_or_image',
    });
    const nameInput = screen.getByLabelText('wallet-data-table.wallet_name');

    const iconRow = iconTrigger.closest(
      '[data-slot="form-item"]'
    )?.parentElement;
    const nameRow = nameInput.closest('[data-slot="form-item"]')?.parentElement;

    expect(iconRow).toBeTruthy();
    expect(iconRow).toBe(nameRow);
    expect(iconRow).toHaveClass('flex', 'items-start');
    expect(iconRow).not.toHaveClass('items-end');

    // The Input primitive is h-9; the picker uses the matching icon button size.
    expect(nameInput).toHaveClass('h-9');
    expect(iconTrigger).toHaveClass('size-9');
    expect(iconTrigger.className).not.toMatch(/\bh-10\b/);
  });
});
