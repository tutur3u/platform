/**
 * EduFest workshop page: the public run of show. Each step shows its slot,
 * duration, seat, lead and products; a live clock and a 45-minute timeline
 * sit above it. Readiness, owners and fallbacks are staff-only and live in
 * the workshop preparation hub, never on this page.
 */
import { ArrowRight, Lock } from '@tuturuuu/icons';
import { timelineSegments } from '../../content/workshops/edufest-2026-clock';
import {
  type Lead,
  type Product,
  RUN_OF_SHOW,
  type RunStep,
  SESSION_MINUTES,
  workshopTime,
} from '../../content/workshops/edufest-2026-run';
import { WsSessionClock } from './session-clock';
import { type EduMessages, fill, UpskiiMark, UpskiiText } from './shared';

export const HOST_EVENT_URL = 'https://ieeai.net/edufest';

/** The signed-in workshop preparation hub (apps/web; staff only). */
export const PREP_URL = 'https://tuturuuu.com/workshops/edufest-2026/prep';

function ProductMark({ product, t }: { product: Product; t: EduMessages }) {
  return product === 'upskii' ? (
    <span className="ws-tool">
      <UpskiiMark text={t.tools.names.upskii} />
    </span>
  ) : (
    <span className="ws-tool">{t.tools.names[product]}</span>
  );
}

/** "Cường → Phúc" on a handover step, "Phúc · Cường" when both lead. */
function StepLead({ step, t }: { step: RunStep; t: EduMessages }) {
  const names = step.leads.map((lead: Lead) => t.agenda.leads[lead]);
  const lead = names.join(step.handover ? ' → ' : ' · ');
  return <p className="ws-run-lead">{fill(t.agenda.leadBy, { lead })}</p>;
}

function StepTime({ step, t }: { step: RunStep; t: EduMessages }) {
  return (
    <div className="ws-run-time">
      <span className="ws-run-code">{step.id.toUpperCase()}</span>
      <span className="ws-run-mins">
        {workshopTime(step.start)}–{workshopTime(step.end)}
      </span>
      <span className="ws-run-len">
        {fill(t.agenda.time.duration, { n: step.end - step.start })}
      </span>
    </div>
  );
}

/** The 45 minutes as one bar, a segment per step (doors excluded). */
function Timeline({ t }: { t: EduMessages }) {
  return (
    <figure className="ws-timeline">
      <figcaption>{t.agenda.timeline}</figcaption>
      <ol>
        {timelineSegments().map((segment) => (
          <li
            key={segment.id}
            className={`ws-timeline-seg ${segment.seat}`}
            style={{ flexGrow: segment.minutes }}
          >
            <a href={`#ws-step-${segment.id}`}>
              <span>{segment.id.toUpperCase()}</span>
              <span className="ws-timeline-len">
                {fill(t.agenda.time.duration, { n: segment.minutes })}
              </span>
            </a>
          </li>
        ))}
      </ol>
      <div className="ws-timeline-axis" aria-hidden>
        <span>{workshopTime(0)}</span>
        <span>{workshopTime(SESSION_MINUTES)}</span>
      </div>
    </figure>
  );
}

function StepCard({ step, t }: { step: RunStep; t: EduMessages }) {
  const id = step.id;
  return (
    <li id={`ws-step-${id}`} className="ws-run-step" data-step={id}>
      <StepTime step={step} t={t} />
      <div className="ws-run-card">
        <div className="ws-run-tags">
          <span className={`ws-seat ${step.seat}`}>
            {t.agenda.seats[step.seat]}
          </span>
          {step.products.map((product) => (
            <ProductMark key={product} product={product} t={t} />
          ))}
          {step.handover ? (
            <span className="ws-run-handover">
              {t.agenda.handover}
              <span>{t.tools.names[step.handover.from]}</span>
              <ArrowRight size={13} aria-hidden />
              <span>{t.tools.names[step.handover.to]}</span>
            </span>
          ) : null}
        </div>
        <h3>
          <UpskiiText text={t.agenda.items[id].title} />
        </h3>
        <StepLead step={step} t={t} />
        <p>
          <UpskiiText text={t.agenda.items[id].body} />
        </p>
      </div>
    </li>
  );
}

export function WsAgenda({ t, now }: { t: EduMessages; now: number }) {
  return (
    <section className="section ws-run" aria-labelledby="ws-agenda">
      <header className="section-head ws-run-head">
        <div>
          <h2 id="ws-agenda">{t.agenda.title}</h2>
          <p>
            <UpskiiText text={t.agenda.subtitle} />
          </p>
          <p className="ws-run-meta">
            <a href={HOST_EVENT_URL} target="_blank" rel="noopener noreferrer">
              {t.agenda.host}
            </a>
            <span>{t.agenda.timesNote}</span>
          </p>
          <p className="ws-run-prep">
            <a href={PREP_URL} rel="nofollow">
              <Lock size={14} aria-hidden />
              {t.agenda.prep.label}
            </a>
            <span>{t.agenda.prep.note}</span>
          </p>
        </div>
        <WsSessionClock t={t} initialNow={now} />
      </header>
      <Timeline t={t} />
      <ol className="ws-run-list">
        {RUN_OF_SHOW.map((step) => (
          <StepCard key={step.id} step={step} t={t} />
        ))}
      </ol>
    </section>
  );
}
