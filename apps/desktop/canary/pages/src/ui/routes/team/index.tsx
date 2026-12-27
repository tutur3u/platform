import { useRouter } from '@tanstack/react-router';
import { CloudOff, Lock } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  type ComponentType,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
} from 'react';
import {
  isTeamScreen,
  type TeamAnswer,
  type TeamScreenId,
} from '../../../../../src/shared/team/screens';
import { Message } from '../../app/boundary';
import { usePlace } from '../../app/place';
import { useI18n } from '../../i18n';
import { SCREEN_PAGES, type TeamScreenProps } from './screens';
import { teamMenu } from './use-team';

/** Loaded when it is first opened, and then kept. It holds no data. */
const pages = new Map<TeamScreenId, ComponentType<TeamScreenProps>>();
function pageOf(id: TeamScreenId) {
  const known = pages.get(id);
  if (known) return known;
  const made = lazy(async () => ({ default: await SCREEN_PAGES[id]() }));
  pages.set(id, made);
  return made;
}

/** Says no without a reason, and without the name of a screen. */
export function NoAccess() {
  const { t } = useI18n();
  return <Message icon={Lock} title={t('team.noTitle')} hint={t('team.no')} />;
}

/** Nobody could say whether this account has access. */
export function TryLater() {
  const { t } = useI18n();
  return (
    <Message
      icon={CloudOff}
      title={t('team.laterTitle')}
      hint={t('team.laterHint')}
    />
  );
}

/** The frame of the team's screens: the menu, and the one that is open. */
export function TeamPage() {
  const { t } = useI18n();
  const { history } = useRouter();
  const [, id] = usePlace();
  const [answer, setAnswer] = useState<TeamAnswer<TeamScreenId[]> | null>(null);
  const [isRefused, setRefused] = useState(false);
  useEffect(() => {
    let isHere = true;
    void teamMenu().then((said) => {
      if (isHere) setAnswer(said);
    });
    return () => {
      isHere = false;
    };
  }, []);
  const refuse = useCallback(() => setRefused(true), []);

  if (!answer) return null;
  // Without a yes, not even the name of a screen is drawn.
  if (answer.state === 'later') return <TryLater />;
  const menu = answer.state === 'shown' ? answer.value : [];
  if (isRefused || !isTeamScreen(id) || !menu.includes(id)) return <NoAccess />;
  const Screen = pageOf(id);
  return (
    <>
      {menu.length > 1 && (
        <nav
          aria-label={t('team.menu')}
          className="flex flex-wrap gap-1 border-b px-4 py-2 md:px-6"
        >
          {menu.map((one) => (
            <Button
              key={one}
              size="sm"
              variant={one === id ? 'secondary' : 'ghost'}
              aria-current={one === id ? 'page' : undefined}
              onClick={() => history.push(`/team/${one}`)}
            >
              {t(`team.${one}`)}
            </Button>
          ))}
        </nav>
      )}
      <Suspense fallback={null}>
        <Screen key={id} onNo={refuse} />
      </Suspense>
    </>
  );
}
