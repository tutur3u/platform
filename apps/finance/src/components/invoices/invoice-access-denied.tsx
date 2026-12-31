import type { FinancePermissionRequestUser } from '@tuturuuu/ui/finance/shared/finance-permission-warning-dialog';
import { FinanceAccessDenied } from '../finance-access-denied';

interface InvoiceAccessDeniedProps {
  user: FinancePermissionRequestUser;
}

export function InvoiceAccessDenied({ user }: InvoiceAccessDeniedProps) {
  return (
    <FinanceAccessDenied missingPermissions={['view_invoices']} user={user} />
  );
}
