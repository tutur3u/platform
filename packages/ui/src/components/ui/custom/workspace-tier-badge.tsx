import { cn } from '@tuturuuu/utils/format';
import type { ComponentProps } from 'react';
import { Badge } from '../badge';

/** Tier tokens shared by workspace pickers, billing and Meet. */
export function workspaceTierBadgeClassName(tier?: string | null) {
  switch (tier) {
    case 'PLUS':
      return 'border-dynamic-blue/50 bg-dynamic-blue/10 text-dynamic-blue';
    case 'PRO':
      return 'border-dynamic-purple/50 bg-dynamic-purple/10 text-dynamic-purple';
    case 'MAX':
    case 'ULTRA':
    case 'ENTERPRISE':
      return 'border-dynamic-yellow/50 bg-dynamic-yellow/10 text-dynamic-yellow';
    default:
      return 'border-muted-foreground/30 bg-muted/50 text-muted-foreground';
  }
}

/** Compact outline badge naming a workspace tier; an empty tier reads FREE. */
export function WorkspaceTierBadge({
  tier,
  className,
  ...props
}: Omit<ComponentProps<typeof Badge>, 'children'> & {
  tier?: string | null;
}) {
  return (
    <Badge
      variant="outline"
      className={cn(
        // oxlint-disable-next-line shadcn/no-arbitrary-values, shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
        'h-4 shrink-0 px-1 py-0 font-medium text-[10px]',
        // oxlint-disable-next-line shadcn/require-static-classes -- pin-2c follow-up: design-preserving refactor
        workspaceTierBadgeClassName(tier),
        className
      )}
      {...props}
    >
      {tier || 'FREE'}
    </Badge>
  );
}
