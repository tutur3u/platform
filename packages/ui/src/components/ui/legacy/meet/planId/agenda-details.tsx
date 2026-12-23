'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Pencil, Plus } from '@tuturuuu/icons';
import { type MeetPlanSnapshot, updateMeetPlan } from '@tuturuuu/internal-api';
import type { MeetTogetherPlan } from '@tuturuuu/types/primitives/MeetTogetherPlan';
import type { JSONContent } from '@tuturuuu/types/tiptap';
import { Button } from '@tuturuuu/ui/button';
import { useTimeBlocking } from '@tuturuuu/ui/hooks/time-blocking-provider';
import { RichTextEditor } from '@tuturuuu/ui/text-editor/editor';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';

interface AgendaDetailsProps {
  plan: MeetTogetherPlan;
}

export default function AgendaDetails({ plan }: AgendaDetailsProps) {
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useTimeBlocking();
  const [editContent, setEditContent] = useState<JSONContent | null>(
    plan.agenda_content || null
  );
  const [isEditing, setIsEditing] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const mutation = useMutation({
    mutationFn: (agendaContent: JSONContent | null) =>
      updateMeetPlan(plan.id!, { agenda_content: agendaContent }),
    onMutate: async (agendaContent) => {
      if (!plan.id) return {};
      const queryKey = ['meet-plan', plan.id] as const;
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<MeetPlanSnapshot>(queryKey);
      if (previous)
        queryClient.setQueryData<MeetPlanSnapshot>(queryKey, {
          ...previous,
          plan: {
            ...previous.plan,
            agenda_content: agendaContent ?? undefined,
          },
        });
      return { previous };
    },
    onError: (_error, _agenda, context) => {
      if (plan.id && context?.previous)
        queryClient.setQueryData(['meet-plan', plan.id], context.previous);
    },
    onSuccess: (snapshot) => {
      if (plan.id) queryClient.setQueryData(['meet-plan', plan.id], snapshot);
    },
  });

  const handleEdit = useCallback(() => {
    setIsEditing(true);
    setSaveFailed(false);
    setEditContent(plan.agenda_content || null);
  }, [plan.agenda_content]);

  const handleCancel = useCallback(() => {
    setIsEditing(false);
    setEditContent(plan.agenda_content || null);
  }, [plan.agenda_content]);

  const handleSave = useCallback(async () => {
    if (!plan.id) return;

    setIsLoading(true);
    setSaveFailed(false);
    try {
      await mutation.mutateAsync(editContent);
      setIsEditing(false);
      router.refresh();
    } catch (error) {
      console.error('Error saving agenda:', error);
      setSaveFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, [editContent, mutation, plan.id, router]);

  const handleContentChange = useCallback((content: JSONContent | null) => {
    setEditContent(content || null);
  }, []);

  // Only allow platform users to edit (not guest users)
  const canEdit = !!user && !user.is_guest;

  return (
    <section aria-labelledby="plan-agenda-heading" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2
          id="plan-agenda-heading"
          className="font-semibold text-base tracking-tight"
        >
          {t('meet-together.agenda')}
        </h2>
        {isEditing ? (
          <div className="flex gap-2">
            <Button
              onClick={handleCancel}
              variant="outline"
              size="sm"
              disabled={isLoading}
            >
              {t('common.cancel')}
            </Button>
            <Button onClick={handleSave} size="sm" disabled={isLoading}>
              {isLoading
                ? t('meet-together-plan-details.saving')
                : t('common.save')}
            </Button>
          </div>
        ) : canEdit ? (
          <Button onClick={handleEdit} variant="outline" size="sm">
            {plan.agenda_content ? <Pencil /> : <Plus />}
            {plan.agenda_content
              ? t('common.edit')
              : t('meet-together-plan-details.add_agenda')}
          </Button>
        ) : null}
      </div>

      {isEditing && saveFailed && (
        <p role="alert" className="text-destructive text-sm">
          {t('meet-together-plan-details.cant_update_plan_right_now')}
        </p>
      )}

      {plan.agenda_content || isEditing ? (
        <div className="rounded-xl border bg-card p-4">
          <RichTextEditor
            content={isEditing ? editContent : plan.agenda_content || null}
            onChange={isEditing ? handleContentChange : undefined}
            readOnly={!isEditing}
            className="max-h-screen w-full"
          />
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed bg-card px-4 py-8 text-center">
          <ClipboardList aria-hidden className="size-5 text-muted-foreground" />
          <p className="font-medium text-sm">
            {t('meet-together-plan-details.no_agenda_title')}
          </p>
          <p className="max-w-md text-muted-foreground text-sm">
            {t('meet-together-plan-details.no_agenda_description')}
          </p>
        </div>
      )}
    </section>
  );
}
