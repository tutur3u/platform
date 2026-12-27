import * as Shared from '@tuturuuu/ui/select';
import type { ComponentProps } from 'react';

export { Select, SelectContent, SelectGroup, SelectLabel, SelectValue } from '@tuturuuu/ui/select';

export function SelectTrigger({ onFocus, onPointerEnter, ...props }: ComponentProps<typeof Shared.SelectTrigger>) {
  function showLabel(element: HTMLButtonElement) {
    const label = element.querySelector('[data-slot="select-value"]');
    element.title = label?.textContent ?? '';
  }
  return (
    <Shared.SelectTrigger
      {...props}
      onFocus={(event) => {
        showLabel(event.currentTarget);
        onFocus?.(event);
      }}
      onPointerEnter={(event) => {
        showLabel(event.currentTarget);
        onPointerEnter?.(event);
      }}
    />
  );
}

export function SelectItem({ children, ...props }: ComponentProps<typeof Shared.SelectItem>) {
  return <Shared.SelectItem title={typeof children === 'string' ? children : undefined} {...props}>{children}</Shared.SelectItem>;
}
