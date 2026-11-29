'use client';

import {
  AlertTriangle,
  Clock,
  Loader2,
  ShieldCheck,
  ShieldOff,
} from '@tuturuuu/icons';
import { getInternalApiClient } from '@tuturuuu/internal-api/client';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@tuturuuu/ui/card';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { toast } from '@tuturuuu/ui/sonner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import { Textarea } from '@tuturuuu/ui/textarea';
import type {
  GuestVerificationOverrideRecord,
  GuestVerificationProduct,
  GuestVerificationScope,
  GuestVerificationStatusResponse,
} from '@tuturuuu/utils/guest-verification-override';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';

const DURATION_OPTIONS = [
  { labelKey: 'duration_30m', seconds: 30 * 60 },
  { labelKey: 'duration_1h', seconds: 60 * 60 },
  { labelKey: 'duration_2h', seconds: 2 * 60 * 60 },
  { labelKey: 'duration_4h', seconds: 4 * 60 * 60 },
  { labelKey: 'duration_8h', seconds: 8 * 60 * 60 },
  { labelKey: 'duration_24h', seconds: 24 * 60 * 60 },
] as const;

function formatUtc(iso: string | null) {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return `${new Date(ms).toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

export function GuestVerificationClient({
  products,
  initialStatus,
}: {
  products: GuestVerificationProduct[];
  initialStatus: GuestVerificationStatusResponse;
}) {
  const t = useTranslations('guest-verification-admin');
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [product, setProduct] = useState<GuestVerificationProduct>(
    products[0] ?? 'meet'
  );
  const [scope, setScope] = useState<GuestVerificationScope>('product');
  const [scopeId, setScopeId] = useState('');
  const [ttlSeconds, setTtlSeconds] = useState(String(2 * 60 * 60));
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const activeOverrides = initialStatus.overrides.filter((row) => row.active);

  async function submitDisable(event: React.FormEvent) {
    event.preventDefault();
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) {
      toast.error(t('reason_required'));
      return;
    }
    if (scope !== 'product' && !scopeId.trim()) {
      toast.error(t('scope_id_required'));
      return;
    }

    setSubmitting(true);
    try {
      const response = await getInternalApiClient().fetch(
        '/api/v1/infrastructure/guest-verification',
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'disable',
            product,
            scope,
            scopeId: scope === 'product' ? null : scopeId.trim(),
            ttlSeconds: Number(ttlSeconds),
            reason: trimmedReason,
            client: 'admin-ui',
          }),
        }
      );
      const body = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        toast.error(body?.error ?? t('disable_failed'));
        return;
      }
      setReason('');
      setScopeId('');
      toast.success(t('disable_success'));
      startRefresh(() => router.refresh());
    } finally {
      setSubmitting(false);
    }
  }

  async function reenableOverride(override: GuestVerificationOverrideRecord) {
    setSubmitting(true);
    try {
      const response = await getInternalApiClient().fetch(
        '/api/v1/infrastructure/guest-verification',
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'enable',
            product: override.product,
            scope: override.scope,
            scopeId: override.scopeId,
            reason: t('reenable_default_reason'),
            client: 'admin-ui',
          }),
        }
      );
      const body = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        toast.error(body?.error ?? t('enable_failed'));
        return;
      }
      toast.success(t('enable_success'));
      startRefresh(() => router.refresh());
    } finally {
      setSubmitting(false);
    }
  }

  const busy = submitting || refreshing;

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="space-y-1">
        <h1 className="font-semibold text-2xl tracking-tight">{t('title')}</h1>
        <p className="text-muted-foreground text-sm">{t('description')}</p>
      </div>

      {activeOverrides.length > 0 ? (
        <Alert
          role="status"
          className="border-dynamic-yellow/40 bg-dynamic-yellow/10 text-foreground"
        >
          <AlertTriangle className="size-4 text-dynamic-yellow" />
          <AlertTitle>{t('active_banner_title')}</AlertTitle>
          <AlertDescription>
            {t('active_banner_description', { count: activeOverrides.length })}
          </AlertDescription>
        </Alert>
      ) : (
        <Alert>
          <ShieldCheck className="size-4 text-primary" />
          <AlertTitle>{t('default_on_title')}</AlertTitle>
          <AlertDescription>{t('default_on_description')}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t('disable_card_title')}</CardTitle>
            <CardDescription>{t('disable_card_description')}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submitDisable} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="gv-product">{t('product_label')}</Label>
                  <Select
                    value={product}
                    onValueChange={(value) =>
                      setProduct(value as GuestVerificationProduct)
                    }
                    disabled={busy}
                  >
                    <SelectTrigger id="gv-product">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {products.map((item) => (
                        <SelectItem key={item} value={item}>
                          {t(`product_${item}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="gv-scope">{t('scope_label')}</Label>
                  <Select
                    value={scope}
                    onValueChange={(value) =>
                      setScope(value as GuestVerificationScope)
                    }
                    disabled={busy}
                  >
                    <SelectTrigger id="gv-scope">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="product">
                        {t('scope_product')}
                      </SelectItem>
                      <SelectItem value="workspace">
                        {t('scope_workspace')}
                      </SelectItem>
                      <SelectItem value="room">{t('scope_room')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {scope !== 'product' ? (
                <div className="space-y-2">
                  <Label htmlFor="gv-scope-id">
                    {scope === 'workspace'
                      ? t('workspace_id_label')
                      : t('room_id_label')}
                  </Label>
                  <Input
                    id="gv-scope-id"
                    value={scopeId}
                    onChange={(event) => setScopeId(event.target.value)}
                    placeholder={t('uuid_placeholder')}
                    disabled={busy}
                    required
                  />
                </div>
              ) : null}

              <div className="space-y-2">
                <Label htmlFor="gv-duration">{t('duration_label')}</Label>
                <Select
                  value={ttlSeconds}
                  onValueChange={setTtlSeconds}
                  disabled={busy}
                >
                  <SelectTrigger id="gv-duration">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DURATION_OPTIONS.map((option) => (
                      <SelectItem
                        key={option.seconds}
                        value={String(option.seconds)}
                      >
                        {t(option.labelKey)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-muted-foreground text-xs">
                  {t('duration_hint')}
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="gv-reason">{t('reason_label')}</Label>
                <Textarea
                  id="gv-reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder={t('reason_placeholder')}
                  maxLength={500}
                  rows={3}
                  disabled={busy}
                  required
                />
              </div>

              <Button type="submit" disabled={busy} className="w-full">
                {busy ? (
                  <Loader2 className="mr-2 size-4 animate-spin" />
                ) : (
                  <ShieldOff className="mr-2 size-4" />
                )}
                {t('disable_submit')}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('active_card_title')}</CardTitle>
            <CardDescription>{t('active_card_description')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {activeOverrides.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {t('no_active_overrides')}
              </p>
            ) : (
              activeOverrides.map((override) => (
                <div
                  key={override.id}
                  className="flex flex-col gap-3 rounded-lg border p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">
                          {t(`product_${override.product}`)}
                        </Badge>
                        <Badge variant="secondary">
                          {t(`scope_${override.scope}`)}
                        </Badge>
                        {override.scopeId ? (
                          <code className="text-xs">{override.scopeId}</code>
                        ) : null}
                      </div>
                      <p className="text-sm">{override.reason}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void reenableOverride(override)}
                    >
                      <ShieldCheck className="mr-1.5 size-4" />
                      {t('reenable_button')}
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-muted-foreground text-xs">
                    <span className="flex items-center gap-1">
                      <Clock className="size-3.5" />
                      {t('expires_at', {
                        time: formatUtc(override.expiresAt),
                      })}
                    </span>
                    {override.createdByEmail ? (
                      <span>{override.createdByEmail}</span>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t('audit_card_title')}</CardTitle>
          <CardDescription>{t('audit_card_description')}</CardDescription>
        </CardHeader>
        <CardContent>
          {initialStatus.audit.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t('audit_empty')}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('audit_col_time')}</TableHead>
                  <TableHead>{t('audit_col_action')}</TableHead>
                  <TableHead>{t('audit_col_scope')}</TableHead>
                  <TableHead>{t('audit_col_actor')}</TableHead>
                  <TableHead>{t('audit_col_reason')}</TableHead>
                  <TableHead>{t('audit_col_expires')}</TableHead>
                  <TableHead>{t('audit_col_client')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {initialStatus.audit.map((entry) => (
                  <TableRow key={String(entry.id)}>
                    <TableCell className="whitespace-nowrap text-xs">
                      {formatUtc(entry.occurredAt)}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          entry.action === 'disable' ? 'destructive' : 'outline'
                        }
                      >
                        {t(`action_${entry.action}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      <span>{t(`product_${entry.product}`)}</span>
                      {' / '}
                      <span>{t(`scope_${entry.scope}`)}</span>
                      {entry.scopeId ? (
                        <div className="font-mono text-muted-foreground">
                          {entry.scopeId}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-xs">
                      {entry.actorEmail}
                    </TableCell>
                    <TableCell className="max-w-xs break-words text-xs">
                      {entry.reason}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      {formatUtc(entry.expiresAt)}
                    </TableCell>
                    <TableCell className="text-xs">{entry.client}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
