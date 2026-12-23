'use client';

import { Pencil, Trash, X } from '@tuturuuu/icons';
import { deleteWorkspaceFlashcard } from '@tuturuuu/internal-api/education';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type React from 'react';
import { type ReactElement, useState } from 'react';
import { Flashcard } from 'react-quizlet-flashcard';
import { useClassRefusal } from '@/lib/use-class-refusal';
import FlashcardForm from '../../../../../flashcards/form';

export default function ClientFlashcards({
  wsId,
  moduleId,
  cards,
  previewMode = false,
}: {
  wsId: string;
  moduleId: string;
  cards: Array<
    | {
        id: string;
        front: string;
        back: string;
        frontHTML: ReactElement;
        backHTML: ReactElement;
        frontCardStyle?: React.CSSProperties;
        frontContentStyle?: React.CSSProperties;
        backCardStyle?: React.CSSProperties;
        backContentStyle?: React.CSSProperties;
        className?: string;
        height?: string;
        width?: string;
        borderRadius?: string;
        style?: React.CSSProperties;
      }
    | undefined
  >;
  previewMode?: boolean;
}) {
  const router = useRouter();
  const t = useTranslations();
  const explainRefusal = useClassRefusal();

  const [editingCardId, setEditingCardId] = useState<string | null>(null);

  const onDelete = async (id: string) => {
    try {
      await deleteWorkspaceFlashcard(wsId, id);
      router.refresh();
    } catch (error) {
      console.log(error);
      toast.error(t('settings-account.error-occurred'), {
        description:
          explainRefusal(error) ?? t('settings-account.please-try-again'),
      });
    }
  };

  return (
    <>
      {cards.map((card, idx) => (
        <div
          key={card?.id || idx}
          className={cn(
            previewMode ||
              'rounded-lg border border-foreground/5 bg-foreground/5 p-2 md:p-4'
          )}
        >
          {editingCardId === card?.id ? (
            <>
              <FlashcardForm
                wsId={wsId}
                moduleId={moduleId}
                data={{
                  id: card.id,
                  ws_id: wsId,
                  front: card.front,
                  back: card.back,
                }}
                onFinish={() => setEditingCardId(null)}
              />
              <div className="mt-4 flex items-center justify-end gap-2">
                <Button variant="ghost" onClick={() => setEditingCardId(null)}>
                  <X className="h-5 w-5" />
                  {t('common.cancel')}
                </Button>
              </div>
            </>
          ) : (
            <>
              {card && (
                <Flashcard
                  front={{ html: card.frontHTML, style: card.frontCardStyle }}
                  back={{ html: card.backHTML, style: card.backCardStyle }}
                  className={card.className}
                  style={{
                    width: card.width,
                    height: card.height,
                    borderRadius: card.borderRadius,
                    ...card.style,
                  }}
                />
              )}
              {previewMode || (
                <div className="mt-4 flex items-center justify-end gap-2">
                  <Button
                    onClick={
                      card?.id ? () => setEditingCardId(card.id) : undefined
                    }
                  >
                    <Pencil className="h-5 w-5" />
                    {t('common.edit')}
                  </Button>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button variant="destructive">
                        <Trash className="h-5 w-5" />
                        {t('common.delete')}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>
                          {t('common.confirm_delete_title')}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                          {t('common.confirm_delete_description')}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>
                          {t('common.cancel')}
                        </AlertDialogCancel>
                        <AlertDialogAction
                          onClick={
                            card?.id ? () => onDelete(card.id) : undefined
                          }
                        >
                          {t('common.continue')}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              )}
            </>
          )}
        </div>
      ))}
    </>
  );
}
