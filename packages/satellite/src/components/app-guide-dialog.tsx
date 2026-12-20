'use client';

import { ArrowRight, Check, Compass, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';

const STEPS = ['discover', 'try', 'continue'] as const;

export function AppGuideDialog({
  appTitle,
  onClose,
  onComplete,
  onStepChange,
  open,
  requiresConfirmation,
  step,
}: {
  appTitle: string | undefined;
  onClose: () => void;
  onComplete: () => void;
  onStepChange: (nextStep: number) => void;
  open: boolean;
  requiresConfirmation: boolean;
  step: number;
}) {
  const t = useTranslations('onboarding_guide');
  const currentStep = STEPS[step] ?? STEPS[0];
  const isLastStep = step === STEPS.length - 1;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="overflow-hidden sm:max-w-xl">
        <div className="absolute inset-x-0 top-0 h-24 bg-primary/10 blur-2xl" />
        <DialogHeader className="relative">
          <div className="mb-3 grid size-10 place-items-center rounded-xl border bg-background shadow-sm">
            <Compass className="size-5" />
          </div>
          <DialogTitle>{appTitle}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>

        <div className="relative my-2 grid grid-cols-3 gap-2">
          {STEPS.map((item, index) => (
            <div
              key={item}
              className={cn(
                'h-1.5 rounded-full bg-muted',
                index <= step && 'bg-primary'
              )}
            />
          ))}
        </div>

        <div className="relative rounded-2xl border bg-muted/20 p-5">
          <div className="mb-4 flex items-center gap-3">
            <div className="grid size-8 place-items-center rounded-full border bg-background font-semibold text-sm">
              {step + 1}
            </div>
            <h3 className="font-semibold">{t(`step_${currentStep}`)}</h3>
          </div>
          <p className="text-muted-foreground text-sm leading-relaxed">
            {t(`step_${currentStep}_description`)}
          </p>
          {requiresConfirmation && (
            <p className="mt-4 rounded-xl border bg-background p-3 text-xs leading-relaxed">
              {t('confirmation_note')}
            </p>
          )}
        </div>

        <DialogFooter className="relative flex-row justify-between sm:justify-between">
          <Button type="button" variant="ghost" onClick={onClose}>
            <X className="size-4" />
            {t('close')}
          </Button>
          <Button
            type="button"
            onClick={() => (isLastStep ? onComplete() : onStepChange(step + 1))}
          >
            {isLastStep ? (
              <Check className="size-4" />
            ) : (
              <ArrowRight className="size-4" />
            )}
            {isLastStep ? t('done') : t('next')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
