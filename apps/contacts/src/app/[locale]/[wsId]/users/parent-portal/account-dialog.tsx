'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { AccountRequest } from './account-row';
import { accountFailure, changeAccount, isUnsentInvite } from './accounts-api';
import { revokeParentPortal, verifyParentPortalFamily } from './api';
import { ConfirmDialog } from './send-dialogs';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

/** A recorded parent is named by their record, any other by their link. */
const target = ({ parent }: AccountRequest) =>
  parent?.guardianId
    ? { guardianId: parent.guardianId }
    : parent?.linkId
      ? { linkId: parent.linkId }
      : {};

function apply(
  wsId: string,
  request: AccountRequest,
  typed: { name: string; email: string }
): Promise<unknown> {
  const { parent, student, type } = request;
  switch (type) {
    case 'invite':
      return changeAccount(wsId, {
        action: 'invite',
        contactId: student.contactId,
        ...target(request),
        ...typed,
      });
    case 'rename':
      return changeAccount(wsId, {
        action: 'rename',
        ...target(request),
        name: typed.name,
      });
    case 'verify':
      return verifyParentPortalFamily(wsId, parent?.linkId as string);
    case 'stop':
      return revokeParentPortal(wsId, parent?.verificationId as string);
    case 'cancel':
      return changeAccount(wsId, {
        action: 'cancel',
        guardianId: parent?.guardianId as string,
      });
    case 'disconnect':
      return changeAccount(wsId, {
        action: 'disconnect',
        linkId: parent?.linkId as string,
      });
    case 'remove':
      return changeAccount(wsId, { action: 'remove', ...target(request) });
  }
}

/** One question before an account changes; an invite and a rename also ask for details. */
export function AccountDialog({
  onClose,
  request,
  wsId,
}: {
  onClose: () => void;
  request: AccountRequest;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const queryClient = useQueryClient();
  const { parent, student, type } = request;
  const [name, setName] = useState(parent?.name ?? '');
  const [email, setEmail] = useState(parent?.email ?? '');
  const typed = { name: name.trim(), email: email.trim() };
  const names = {
    child: student.name ?? t('unnamed_child'),
    parent:
      type === 'verify' && parent?.name && parent.email
        ? `${parent.name} (${parent.email})`
        : (parent?.name ?? parent?.email ?? t('unnamed_guardian')),
  };
  const invite = type === 'invite';
  const asks = invite || type === 'rename';
  const change = useMutation({
    mutationFn: () => apply(wsId, request, typed),
    onSuccess: async () => {
      // The classes and messages show the same parents.
      await queryClient.invalidateQueries({
        queryKey: ['parent-portal', wsId],
      });
      toast.success(t(`accounts.done.${type}`, { email: typed.email }));
      onClose();
    },
    onError: async (error) => {
      await queryClient.invalidateQueries({
        queryKey: ['parent-portal', wsId],
      });
      // What staff typed stays, except once the parent is on the list.
      if (asks && !isUnsentInvite(error)) return;
      toast.error(t(accountFailure(error)));
      onClose();
    },
  });
  const ready = invite
    ? typed.name !== '' && EMAIL.test(typed.email)
    : typed.name !== '' && typed.name !== parent?.name;
  const submit = () => {
    if (!change.isPending && (!asks || ready)) change.mutate();
  };
  return (
    <ConfirmDialog
      confirm={t(
        invite && change.isPending
          ? 'accounts.sending'
          : `accounts.confirm.${type}`
      )}
      description={t(`accounts.hint.${type}`)}
      destructive={!asks && type !== 'verify'}
      disabled={asks && !ready}
      onClose={onClose}
      onConfirm={submit}
      open
      pending={change.isPending}
      title={t(`accounts.title.${type}`, names)}
    >
      {asks && (
        <form
          className="space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="parent-name">{t('accounts.name')}</Label>
            <Input
              autoComplete="off"
              disabled={change.isPending}
              id="parent-name"
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
              value={name}
            />
          </div>
          {invite && (
            <div className="space-y-2">
              <Label htmlFor="parent-email">{t('accounts.email')}</Label>
              <Input
                autoComplete="off"
                disabled={change.isPending}
                id="parent-email"
                inputMode="email"
                maxLength={320}
                onChange={(event) => setEmail(event.target.value)}
                type="email"
                value={email}
              />
            </div>
          )}
          {change.isError && (
            <p className="text-destructive text-sm" role="alert">
              {t(accountFailure(change.error))}
            </p>
          )}
          {/* Lets Enter send from any field. */}
          <button className="hidden" type="submit" />
        </form>
      )}
    </ConfirmDialog>
  );
}
