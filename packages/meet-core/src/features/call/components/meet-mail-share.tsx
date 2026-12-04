'use client';
import { X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import { Dialog, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { WorkspacePeoplePicker } from '@tuturuuu/ui/custom/workspace-people-picker';
import {
  meetMailOrigins,
  meetMailUrl,
} from '@tuturuuu/utils/meet-mail-handoff';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { z } from 'zod';
import { buildJoinUrl } from '../lib/room-code';

const recipientEmail = z.string().trim().toLowerCase().email().max(320);
const maxRecipients = 20;

export function MeetMailShare({
  open,
  onOpenChange,
  meetingId,
  title,
  workspaceId,
  actorId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meetingId: string;
  title: string;
  workspaceId: string;
  actorId: string;
}) {
  const t = useTranslations('meet.mail_handoff');
  const locale = useLocale();
  const [to, setTo] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<
    'invalid_email' | 'duplicate_email'
  >();
  const emailId = useId();
  const emailErrorId = useId();

  function addRecipient(raw: string) {
    const recipient = recipientEmail.safeParse(raw);
    if (!recipient.success) return 'invalid_email';
    if (to.includes(recipient.data)) return 'duplicate_email';
    if (to.length >= maxRecipients) return;
    setTo([...to, recipient.data]);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <LocalizedDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-1.5"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const error = addRecipient(email);
            setEmailError(error);
            if (!error) setEmail('');
          }}
        >
          <Label htmlFor={emailId}>{t('email_address')}</Label>
          <div className="flex min-w-0 gap-2">
            <Input
              id={emailId}
              type="email"
              value={email}
              aria-invalid={!!emailError}
              aria-describedby={emailError ? emailErrorId : undefined}
              disabled={to.length >= maxRecipients}
              onChange={(event) => {
                setEmail(event.target.value);
                setEmailError(undefined);
              }}
            />
            <Button
              type="submit"
              variant="outline"
              disabled={!email.trim() || to.length >= maxRecipients}
            >
              {t('add')}
            </Button>
          </div>
          {emailError && (
            <p
              id={emailErrorId}
              role="alert"
              className="text-destructive text-sm"
            >
              {t(emailError)}
            </p>
          )}
        </form>
        <WorkspacePeoplePicker
          workspaceId={workspaceId}
          emailRequired
          excludedEmails={to}
          disabled={to.length >= maxRecipients}
          labels={{
            trigger: t('search'),
            search: t('search'),
            minimumQuery: t('minimum_query'),
            // loading-text-allowed: the picker renders this as the sr-only label of its skeleton
            loading: t('loading'),
            empty: t('empty'),
            error: t('error'),
            retry: t('retry'),
            contact: t('contact'),
            member: t('member'),
          }}
          onSelect={(person) => {
            if (person.email) addRecipient(person.email);
          }}
        />
        <ul>
          {to.map((email) => (
            <li key={email} className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 break-all">{email}</span>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('remove', { email })}
                onClick={() => setTo(to.filter((value) => value !== email))}
              >
                <X className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground text-sm">{t('preview')}</p>
        {failed && <p role="alert">{t('error')}</p>}
        <Button
          disabled={!to.length}
          onClick={() => {
            try {
              const subject =
                title
                  .replace(/[\x00-\x1f\x7f\u2028\u2029]/gu, ' ')
                  .trim()
                  .slice(0, 160) || t('title');
              const joinUrl = buildJoinUrl(meetMailOrigins().meet, meetingId);
              const url = meetMailUrl(
                {
                  v: 1,
                  source: 'meet',
                  id: crypto.randomUUID(),
                  issuedAt: Date.now(),
                  actorId,
                  workspaceId,
                  subject,
                  joinUrl,
                  body: `${subject}\n${joinUrl}`,
                  to,
                },
                locale
              );
              window.open(url, '_blank', 'noopener,noreferrer');
              onOpenChange(false);
            } catch {
              setFailed(true);
            }
          }}
        >
          {t('open')}
        </Button>
      </LocalizedDialogContent>
    </Dialog>
  );
}
