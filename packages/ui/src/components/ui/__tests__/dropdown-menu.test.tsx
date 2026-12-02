import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
} from '../dropdown-menu';

const START_ITEM_CLASS =
  "relative flex cursor-pointer select-none items-center gap-2 rounded-(--radius-inner) py-1.5 pr-2 pl-8 text-sm outline-hidden focus:bg-accent focus:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0";
const START_INDICATOR_CLASS =
  'pointer-events-none absolute left-2 flex size-3.5 items-center justify-center';
const END_ITEM_CLASS =
  "relative flex cursor-pointer select-none items-center gap-2 rounded-(--radius-inner) py-1.5 pr-8 pl-2 text-sm outline-hidden focus:bg-accent focus:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0";
const END_INDICATOR_CLASS =
  'pointer-events-none absolute right-2 flex size-3.5 items-center justify-center';

function renderItem(indicator?: 'start' | 'end') {
  render(
    <DropdownMenu open>
      <DropdownMenuContent>
        <DropdownMenuCheckboxItem checked indicator={indicator}>
          Allow camera
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return screen.getByRole('menuitemcheckbox', { name: 'Allow camera' });
}

describe('DropdownMenuCheckboxItem', () => {
  it('renders the default item and indicator classes unchanged', () => {
    const item = renderItem();
    expect(item.getAttribute('data-indicator')).toBe('start');
    expect(item.className).toBe(START_ITEM_CLASS);
    expect(item.firstElementChild?.className).toBe(START_INDICATOR_CLASS);
  });

  it('moves the check mark to the end so leading icons align', () => {
    const item = renderItem('end');
    expect(item.getAttribute('data-indicator')).toBe('end');
    expect(item.className).toBe(END_ITEM_CLASS);
    expect(item.firstElementChild?.className).toBe(END_INDICATOR_CLASS);
  });
});
