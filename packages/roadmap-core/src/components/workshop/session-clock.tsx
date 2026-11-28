/** EduFest run of show: the live session clock above the agenda. */
import { Clock } from '@tuturuuu/icons';
import { useEffect, useState } from 'react';
import {
  countdown,
  type SessionClock,
  sessionClock,
} from '../../content/workshops/edufest-2026-clock';
import {
  SESSION_MINUTES,
  workshopTime,
} from '../../content/workshops/edufest-2026-run';
import { type EduMessages, fill, UpskiiText } from './shared';

/**
 * Ticks once a second after hydration. The first render uses `initial`
 * (the page's data time) so the server HTML and hydration agree.
 */
function useTick(initial: number) {
  const [now, setNow] = useState(initial);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function ClockBody({ clock, t }: { clock: SessionClock; t: EduMessages }) {
  const c = t.agenda.clock;
  switch (clock.phase) {
    case 'unscheduled':
      return <p className="ws-clock-note">{c.unscheduled}</p>;
    case 'before':
      return (
        <>
          <p className="ws-clock-kicker">{c.before}</p>
          <p className="ws-clock-big">{countdown(clock.msToDoors)}</p>
        </>
      );
    case 'live': {
      const done = Math.max(0, Math.floor(clock.minute));
      return (
        <>
          <p className="ws-clock-big">
            {workshopTime(Math.floor(clock.minute))}
          </p>
          <div
            className="ws-clock-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={SESSION_MINUTES}
            aria-valuenow={done}
            aria-valuetext={fill(c.progress, { done, total: SESSION_MINUTES })}
          >
            <span style={{ width: `${clock.progress * 100}%` }} />
          </div>
          <p className="ws-clock-now" aria-live="polite">
            <strong>
              {c.now}: {clock.step.id.toUpperCase()}{' '}
              <UpskiiText text={t.agenda.items[clock.step.id].title} />
            </strong>
            <span>{fill(c.left, { n: clock.stepMinutesLeft })}</span>
          </p>
        </>
      );
    }
    case 'buffer':
      return (
        <p className="ws-clock-note">
          {fill(c.buffer, { n: clock.minutesToHardStop })}
        </p>
      );
    case 'ended':
      return <p className="ws-clock-note">{c.ended}</p>;
  }
}

export function WsSessionClock({
  t,
  initialNow,
}: {
  t: EduMessages;
  initialNow: number;
}) {
  const now = useTick(initialNow);
  const clock = sessionClock(now);
  return (
    <div className="ws-clock" data-phase={clock.phase}>
      <p className="ws-clock-label">
        <Clock size={14} aria-hidden />
        {t.agenda.clock.label}
      </p>
      <ClockBody clock={clock} t={t} />
    </div>
  );
}
