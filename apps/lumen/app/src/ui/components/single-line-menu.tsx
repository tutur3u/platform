import * as Shared from '@tuturuuu/ui/dropdown-menu';
import { Children, createContext, isValidElement, useContext, useState, type ComponentProps, type ReactNode } from 'react';

export {
  DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel,
  DropdownMenuPortal, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';

const Close = createContext<() => void>(() => {});

/** The shared menu stays open after a choice. Here a choice closes it. */
export function DropdownMenu({ open, onOpenChange, ...props }: ComponentProps<typeof Shared.DropdownMenu>) {
  const [shown, setShown] = useState(false);
  const change = (next: boolean) => { setShown(next); onOpenChange?.(next); };
  return <Close value={() => change(false)}><Shared.DropdownMenu open={open ?? shown} onOpenChange={change} {...props} /></Close>;
}

function menuText(children: ReactNode): string {
  return Children.toArray(children).map((node) => {
    if (typeof node === 'string' || typeof node === 'number') return node;
    return isValidElement<{ children?: ReactNode }>(node) ? menuText(node.props.children) : '';
  }).join('').trim();
}

export function DropdownMenuItem({ children, onSelect, ...props }: ComponentProps<typeof Shared.DropdownMenuItem>) {
  const close = useContext(Close);
  return (
    <Shared.DropdownMenuItem title={menuText(children)} onSelect={(event) => { close(); onSelect?.(event); }} {...props}>
      <MenuLabel>{children}</MenuLabel>
    </Shared.DropdownMenuItem>
  );
}

export function DropdownMenuSubTrigger({ children, ...props }: ComponentProps<typeof Shared.DropdownMenuSubTrigger>) {
  return (
    <Shared.DropdownMenuSubTrigger title={menuText(children)} {...props}>
      <MenuLabel>{children}</MenuLabel>
    </Shared.DropdownMenuSubTrigger>
  );
}

function MenuLabel({ children }: { children: ReactNode }) {
  const nodes = Children.toArray(children);
  const first = nodes[0];
  const icon = isValidElement<{ children?: ReactNode }>(first) && first.props.children == null ? nodes.shift() : null;
  return <>{icon}<span className="menu-label">{nodes}</span></>;
}
