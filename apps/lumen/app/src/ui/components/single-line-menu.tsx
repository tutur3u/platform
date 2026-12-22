import * as Shared from '@tuturuuu/ui/dropdown-menu';
import { Children, isValidElement, type ComponentProps, type ReactNode } from 'react';

export {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel,
  DropdownMenuPortal, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';

function menuText(children: ReactNode): string {
  return Children.toArray(children).map((node) => {
    if (typeof node === 'string' || typeof node === 'number') return node;
    return isValidElement<{ children?: ReactNode }>(node) ? menuText(node.props.children) : '';
  }).join('').trim();
}

export function DropdownMenuItem({ children, ...props }: ComponentProps<typeof Shared.DropdownMenuItem>) {
  return (
    <Shared.DropdownMenuItem title={menuText(children)} {...props}>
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
