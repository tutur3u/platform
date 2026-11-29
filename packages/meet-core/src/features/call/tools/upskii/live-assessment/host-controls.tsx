'use client';

import { useMutation } from '@tanstack/react-query';
import { requestUpskiiNative } from '@tuturuuu/internal-api/upskii-native';
import type {
  UpskiiLiveControl,
  UpskiiLiveProgress,
  UpskiiLiveView,
} from '@tuturuuu/realtime/meet/upskii-live-schema';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState } from 'react';

export function UpskiiLiveHostControls({
  meetingId,
  presentationKey,
  run,
  phase,
  progress,
  refresh,
}: {
  meetingId: string;
  presentationKey: string;
  run?: UpskiiLiveView;
  phase?: 'waiting' | 'open' | 'closed';
  progress?: UpskiiLiveProgress;
  refresh: () => void;
}) {
  const t = useTranslations('meet.call.upskii.live');
  const [mode, setMode] = useState<'host-paced' | 'self-paced'>('host-paced');
  const [leaderboard, setLeaderboard] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => inFlight.current?.abort(), []);
  const control = useMutation({
    mutationFn: async ({
      operation,
      controller,
    }: {
      operation: UpskiiLiveControl;
      controller: AbortController;
    }) => {
      try {
        await requestUpskiiNative(
          { meetingId, presentationKey, operation, live: true },
          controller.signal
        );
      } finally {
        if (!controller.signal.aborted) refresh();
        inFlight.current = null;
      }
    },
    gcTime: 0,
    retry: false,
  });
  const send = (operation: UpskiiLiveControl) => {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    control.mutate({ operation, controller });
  };
  return (
    <section className="w-full max-w-3xl space-y-3 text-left">
      {run ? (
        <>
          <p className="text-sm">
            {t('progress', {
              submitted: progress?.submitted ?? 0,
              started: progress?.started ?? 0,
            })}
          </p>
          <div className="flex flex-wrap gap-2">
            {phase === 'open' &&
              run.mode === 'host-paced' &&
              run.questionIndex + 1 < run.questionCount && (
                <Button
                  onClick={() =>
                    send({
                      action: 'live_advance',
                      questionIndex: run.questionIndex,
                    })
                  }
                  disabled={control.isPending}
                >
                  {t('advance')}
                </Button>
              )}
            {phase !== 'closed' && (
              <Button
                variant="outline"
                onClick={() => send({ action: 'live_close' })}
                disabled={control.isPending}
              >
                {t('close')}
              </Button>
            )}
            {phase === 'closed' && !run.revealed && (
              <Button
                onClick={() => send({ action: 'live_reveal' })}
                disabled={control.isPending}
              >
                {t('reveal')}
              </Button>
            )}
          </div>
        </>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const seconds = new FormData(event.currentTarget).get(
              'durationSeconds'
            );
            send({
              action: 'live_launch',
              mode,
              durationSeconds: Number(seconds),
              leaderboard,
            });
          }}
        >
          <fieldset disabled={control.isPending} className="space-y-3">
            <RadioGroup
              aria-label={t('mode')}
              value={mode}
              onValueChange={(value) =>
                setMode(value === 'self-paced' ? value : 'host-paced')
              }
            >
              <label className="flex items-center gap-2 text-sm">
                <RadioGroupItem value="host-paced" />
                {t('host_paced')}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <RadioGroupItem value="self-paced" />
                {t('self_paced')}
              </label>
            </RadioGroup>
            <label className="block space-y-1 text-sm">
              <span>{t('seconds')}</span>
              <Input
                name="durationSeconds"
                placeholder={t('seconds_placeholder')}
                type="number"
                required
                min={30}
                max={7200}
                step={1}
                defaultValue={300}
              />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={leaderboard}
                onCheckedChange={(value) => setLeaderboard(value === true)}
              />
              {t('enable_leaderboard')}
            </label>
            <Button type="submit" disabled={control.isPending}>
              {t('launch')}
            </Button>
          </fieldset>
        </form>
      )}
      {control.isError && (
        <p role="alert" className="text-destructive text-sm">
          {t('control_error')}
        </p>
      )}
    </section>
  );
}
