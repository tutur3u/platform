/**
 * @vitest-environment jsdom
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { LabelDialog } from './label-dialog';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const composing = [
  { key: 'Enter', isComposing: true },
  { key: 'Enter', keyCode: 229 },
];

it('submits the label on Enter only once the name is composed', () => {
  const onSubmit = vi.fn(async () => undefined);
  render(
    <LabelDialog
      isSubmitting={false}
      label={null}
      onOpenChange={vi.fn()}
      onSubmit={onSubmit}
      open
    />
  );
  const field = screen.getByLabelText('label_name');
  fireEvent.change(field, { target: { value: 'Lỗi' } });
  for (const event of composing) fireEvent.keyDown(field, event);
  expect(onSubmit).not.toHaveBeenCalled();

  fireEvent.keyDown(field, { key: 'Enter' });
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Lỗi' })
  );
});
