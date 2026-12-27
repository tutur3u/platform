import { Wrench } from '@tuturuuu/icons/lucide';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useId, useState } from 'react';
import {
  isTeamScreen,
  type TeamScreenId,
} from '../../../../../src/shared/team/screens';
import { useI18n } from '../../i18n';
import { call, onChange } from '../../this-mac';

/** The list, as it is drawn. Without a yes there is none, and nothing says so. */
export function TeamTiles({
  screens,
  onOpen,
}: {
  screens: readonly TeamScreenId[];
  onOpen: (screen: TeamScreenId) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  if (screens.length === 0) return null;
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="font-bold text-base">
        {t('team.title')}
      </h2>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14.25rem),1fr))] gap-x-3 gap-y-1">
        {screens.map((screen) => (
          <li key={screen} className="min-w-0">
            <button
              type="button"
              onClick={() => onOpen(screen)}
              className="flex h-full w-full items-center gap-3 rounded-[14px] p-2 text-left outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border bg-card">
                <Wrench className="size-5" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block truncate font-bold text-sm">
                  {t(`team.${screen}`)}
                </span>
                <span className="block truncate text-[0.8125rem] text-muted-foreground leading-4.5">
                  {t(`team.${screen}Brief`)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Asks when Apps opens. The app itself asks the server once at most, and only if the switch is on. */
export function TeamTools() {
  const { t } = useI18n();
  const [screens, setScreens] = useState<readonly TeamScreenId[]>([]);
  useEffect(() => {
    let turn = 0;
    const look = () => {
      turn += 1;
      const mine = turn;
      void call('apps.team').then((answer) => {
        if (mine !== turn) return;
        const list = answer.ok && Array.isArray(answer.value);
        setScreens(
          list ? (answer.value as unknown[]).filter(isTeamScreen) : []
        );
      });
    };
    look();
    const stop = onChange(look);
    return () => {
      turn += 1;
      stop();
    };
  }, []);
  return (
    <TeamTiles
      screens={screens}
      onOpen={(screen) =>
        void call('apps.openTeam', { screen }).then((answer) => {
          if (!answer.ok) toast.error(t('team.failed'));
        })
      }
    />
  );
}
