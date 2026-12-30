import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useState } from 'react';
import {
  VAL_LINKS,
  type ValSwitch,
} from '../../../../../src/shared/val/notice';
import { SettingsRow } from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';

async function ask(name: string, given?: object) {
  const answer = await call(name, given);
  if (!answer.ok) throw new Error(answer.why);
  return answer.value;
}

export const valQuery = queryOptions({
  queryKey: ['settings-mac', 'val'],
  queryFn: async () => (await ask('val.switch')) as ValSwitch,
  networkMode: 'always',
  staleTime: 0,
  retry: false,
});

const PARTS = ['who', 'sent', 'kept', 'never', 'key', 'answers'] as const;
const LINKS = ['terms', 'privacy', 'use', 'about'] as const;

/** Val in Labs. The app itself refuses everything of Val until the notice is accepted, whatever this page shows. */
export function ValRow() {
  const { t } = useI18n();
  const client = useQueryClient();
  const { data: state, isPending, isError } = useQuery(valQuery);
  /** The state that was on screen when the dialog opened. */
  const [opened, setOpened] = useState<ValSwitch>();
  const done = () => {
    setOpened(undefined);
    return client.invalidateQueries(valQuery);
  };
  const failed = () => void toast.error(t('val.failed'));
  const accept = useMutation({
    networkMode: 'always',
    mutationFn: (given: { round: number; version: string }) =>
      ask('val.accept', { ...given, agreed: true }),
    onError: failed,
    onSettled: done,
  });
  const withdraw = useMutation({
    networkMode: 'always',
    mutationFn: (given: { round: number; withKey: boolean }) =>
      ask('val.withdraw', given),
    onSuccess: (result) => {
      if (result === 'both-failed') toast.error(t('val.bothFailed'));
      if (result === 'not-saved') toast.error(t('val.notSaved'));
      if (result === 'key-left') toast.error(t('val.keyLeft'));
    },
    onError: failed,
    onSettled: done,
  });
  const retry = useMutation({
    networkMode: 'always',
    mutationFn: () => ask('val.retry'),
    onError: failed,
    onSettled: done,
  });
  if (isError) return null;
  if (!state) return isPending ? <span data-waiting="" hidden /> : null;
  if (state.is === 'unavailable') {
    return (
      <SettingsRow label={t('val.switch')} hint={t('val.sessionUnknown')}>
        <Button
          variant="outline"
          disabled={retry.isPending}
          onClick={() => retry.mutate()}
        >
          {t('val.retry')}
        </Button>
      </SettingsRow>
    );
  }
  // Another person or another state: what was on screen no longer counts.
  const isSame =
    opened !== undefined &&
    opened.is !== 'signed-out' &&
    opened.is !== 'unavailable' &&
    state.is === opened.is &&
    state.round === opened.round;
  const close = () => setOpened(undefined);
  const hint =
    state.is === 'signed-out'
      ? t('val.signIn')
      : state.isKeyless
        ? `${t('val.switchHint')} ${t('val.elsewhere')}`
        : t('val.switchHint');
  return (
    <>
      <SettingsRow label={t('val.switch')} hint={hint}>
        <Switch
          aria-label={t('val.switch')}
          checked={state.is === 'on'}
          disabled={
            state.is === 'signed-out' || accept.isPending || withdraw.isPending
          }
          onCheckedChange={() => setOpened(state)}
        />
      </SettingsRow>
      {isSame && opened.is === 'off' && (
        <Notice
          busy={accept.isPending}
          onClose={close}
          onAccept={() =>
            accept.mutate({ round: opened.round, version: opened.version })
          }
        />
      )}
      {isSame && opened.is === 'on' && (
        <TurnOff
          busy={withdraw.isPending}
          onClose={close}
          onOff={(withKey) => withdraw.mutate({ round: opened.round, withKey })}
        />
      )}
    </>
  );
}

function Notice({
  busy,
  onClose,
  onAccept,
}: {
  busy: boolean;
  onClose: () => void;
  onAccept: () => void;
}) {
  const { t } = useI18n();
  const [agrees, setAgrees] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogTitle>{t('val.notice.title')}</DialogTitle>
        <DialogDescription>{t('val.notice.intro')}</DialogDescription>
        <div className="space-y-3 text-sm">
          {PARTS.map((part) => (
            <section key={part} className="space-y-0.5">
              <h3 className="font-medium">{t(`val.notice.${part}Title`)}</h3>
              <p className="text-muted-foreground">{t(`val.notice.${part}`)}</p>
            </section>
          ))}
          <p>{t('val.notice.read')}</p>
          <ul className="list-disc space-y-1 pl-5">
            {LINKS.map((link) => (
              <li key={link}>
                <a
                  href={VAL_LINKS[link]}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-4"
                >
                  {t(`val.notice.${link}`)}
                </a>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex items-start gap-2">
          <Checkbox
            id="val-agree"
            checked={agrees}
            disabled={busy}
            onCheckedChange={(value) => setAgrees(value === true)}
          />
          <Label htmlFor="val-agree">{t('val.notice.agree')}</Label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button
            disabled={!agrees || busy}
            onClick={() => agrees && !busy && onAccept()}
          >
            {t('val.notice.accept')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TurnOff({
  busy,
  onClose,
  onOff,
}: {
  busy: boolean;
  onClose: () => void;
  onOff: (withKey: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-asks="">
        <DialogTitle>{t('val.off.title')}</DialogTitle>
        <DialogDescription>{t('val.off.body')}</DialogDescription>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button disabled={busy} onClick={() => onOff(true)}>
            {t('val.off.do')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
