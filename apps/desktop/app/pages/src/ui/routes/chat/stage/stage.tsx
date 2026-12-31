import { X } from '@tuturuuu/icons/lucide';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../../i18n';
import { IconButton } from '../copy-button';
import { keeper } from './keeper';
import { placeFor } from './place';
import { SETTLE_MS, type StageState } from './state';
import type { View } from './view';
import './stage.css';

/** The figure with the round shape behind it. The words of the chat say everything that it shows. */
export default function Stage({
  state,
  onHide,
}: {
  state: StageState;
  onHide: () => void;
}) {
  const { t } = useI18n();
  const row = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View | null>(null);
  const [place, setPlace] = useState<ReturnType<typeof placeFor>>('none');
  const [shown, setShown] = useState(state);
  useEffect(() => {
    let isGone = false;
    void keeper.take().then((taken) => {
      if (!isGone) setView(taken);
    });
    return () => {
      isGone = true;
      keeper.give();
    };
  }, []);
  useEffect(() => {
    const timer = setTimeout(setShown, SETTLE_MS, state);
    return () => clearTimeout(timer);
  }, [state]);
  useLayoutEffect(() => {
    if (view) picture.current?.append(view.canvas);
  }, [view]);
  useEffect(() => view?.setState(shown), [view, shown]);
  useEffect(() => {
    const room = row.current?.parentElement;
    if (!room) return;
    const observer = new ResizeObserver(() =>
      setPlace(placeFor(room.clientWidth, room.clientHeight))
    );
    observer.observe(room);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={row}
      className="mira-stage"
      data-place={view ? place : 'none'}
      data-state={shown}
    >
      <div className="mira-stage-box">
        <div ref={picture} className="mira-stage-picture" aria-hidden="true">
          <span className="mira-stage-shape" />
        </div>
        <p className="mira-stage-name">
          {t('stage.placeholder')}
          <IconButton name={t('stage.hide')} onClick={onHide}>
            <X aria-hidden="true" />
          </IconButton>
        </p>
      </div>
    </div>
  );
}
