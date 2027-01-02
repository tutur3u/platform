'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, UserPlus } from '@tuturuuu/icons';
import { inviteWorkspaceMember } from '@tuturuuu/internal-api/workspaces';
import type { User } from '@tuturuuu/types/primitives/User';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@tuturuuu/ui/form';
import { useForm } from '@tuturuuu/ui/hooks/use-form';
import { Input } from '@tuturuuu/ui/input';
import { zodResolver } from '@tuturuuu/ui/resolvers';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { toast } from '@tuturuuu/ui/sonner';
import { isWorkspaceFullError } from '@tuturuuu/utils/free-member-limit';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import * as z from 'zod';
import { getPayBillingUrl } from '@/lib/pay-app-url';
import { workspaceMembersKeys } from './members-queries';

interface Props {
  wsId: string;
  currentUser?: User;
  canManageMembers?: boolean;
  label?: string;
  variant?: 'outline';
  disabled?: boolean;
}

const FormSchema = z.object({
  wsId: z.guid(),
  email: z.email(),
  memberType: z.enum(['MEMBER', 'GUEST']),
});

export default function InviteMemberButton({
  wsId,
  currentUser,
  canManageMembers,
  label,
  variant,
  disabled,
}: Props) {
  const queryClient = useQueryClient();
  const t = useTranslations('ws-members');
  const tCommon = useTranslations('common');

  const [open, setOpen] = useState(false);

  const form = useForm({
    resolver: zodResolver(FormSchema),
    values: {
      wsId,
      email: '',
      memberType: 'MEMBER' as const,
    },
  });

  const inviteMutation = useMutation({
    mutationFn: async (values: z.infer<typeof FormSchema>) =>
      inviteWorkspaceMember(wsId, {
        email: values.email,
        memberType: values.memberType,
      }),
    onSuccess: (_data, values) => {
      toast.success(t('invitation-sent'), {
        description: t('invitation-sent-description', {
          email: values.email,
        }),
      });
      setOpen(false);
      queryClient.invalidateQueries({
        queryKey: workspaceMembersKeys.lists(),
      });
    },
    onError: (error: Error & { errorCode?: string }) => {
      const full = isWorkspaceFullError(error);
      if (full || error.errorCode === 'SEAT_LIMIT_REACHED') {
        const title = full ? t('invitation-failed') : t('seat-limit-reached');
        toast.error(title, {
          description: full
            ? t('free_places_full')
            : t('seat-limit-reached-description'),
          action: {
            label: t('manage-billing'),
            onClick: () => window.location.assign(getPayBillingUrl(wsId)),
          },
          duration: 10000,
        });
        return;
      }

      toast.error(t('invitation-failed'), {
        description: error.message || t('invitation-failed-description'),
      });
    },
  });

  const inviteMember = async (values: z.infer<typeof FormSchema>) => {
    await inviteMutation.mutateAsync(values);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(open) => {
        if (open) form.reset();
        setOpen(open);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant={variant}
          className="w-full md:w-auto"
          disabled={!wsId || !currentUser || disabled}
        >
          <UserPlus className="h-4 w-4" />
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('invite_dialog_title')}</DialogTitle>
          <DialogDescription>
            {t('invite_dialog_description')}
          </DialogDescription>
        </DialogHeader>

        {canManageMembers ? (
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(inviteMember)}
              className="space-y-3"
            >
              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('invite_email_label')}</FormLabel>
                    <FormControl>
                      <Input placeholder="username@example.com" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="memberType"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('invite_membership_label')}</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="MEMBER">
                          {t('invite_membership_member')}
                        </SelectItem>
                        <SelectItem value="GUEST">
                          {t('invite_membership_guest')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <Button
                type="submit"
                className="w-full"
                disabled={inviteMutation.isPending}
                aria-busy={inviteMutation.isPending}
              >
                {inviteMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                ) : null}
                {t('invite_submit')}
                {inviteMutation.isPending ? (
                  <span className="sr-only">{tCommon('loading')}</span>
                ) : null}
              </Button>
            </form>
          </Form>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-8">
            <p className="text-center text-muted-foreground">
              {t('invite_no_permission')}
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
