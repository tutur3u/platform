import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Command, TrackerView } from '../../../../../src/shared/time-tracker';
import { remaining } from '../../../../../src/shared/pomodoro';
import { call, onChange, onClear } from '../../this-mac';

export function useTracker() {
  const [view, setView] = useState<TrackerView>();
  const [scope,resetScope] = useState(0);
  const [busy, setBusy] = useState(false);
  const [stale,markStale] = useState(false);
  const [failed, fail] = useState(false);
  const epoch = useRef(0);
  const visible = useRef(false);
  const writing = useRef(false);
  const read = useCallback(async () => {
    if (!visible.current || writing.current) return;
    const ticket = ++epoch.current;
    const answer = await call('timer.read');
    if (ticket !== epoch.current) return;
    if (answer.ok) setView(answer.value as TrackerView);
    markStale(!answer.ok);
    fail(!answer.ok);
  }, []);
  useLayoutEffect(() => {
    const clear = () => {
      visible.current = false;
      epoch.current++;
      writing.current = false;
      resetScope((n)=>n+1);
      markStale(false);
      setView(undefined);
      setBusy(false);
      fail(false);
    };
    const refresh = () => {
      visible.current = true;
      void read();
    };
    const reset = onClear(clear);
    const changed = onChange(refresh);
    refresh();
    window.addEventListener('focus', read);
    return () => {
      reset();
      changed();
      window.removeEventListener('focus', read);
      clear();
    };
  }, [read]);
  useLayoutEffect(() => {
    if (!view?.plan.run?.since) return;
    const timer = setTimeout(() => void read(), remaining(view.plan, Date.now()) + 100);
    return () => clearTimeout(timer);
  }, [view,read]);
  const send = async (action: Command) => {
    if (!view || stale || !visible.current || writing.current) return false;
    const ticket = ++epoch.current;
    writing.current = true;
    setBusy(true);
    const answer = await call('timer.change', { revision:view.revision, action }, 'unknown');
    if (ticket !== epoch.current) return false;
    writing.current = false;
    setBusy(false);
    if (answer.ok) {
      setView(answer.value as TrackerView);
      fail(false);
    } else {
      await read();
      if (visible.current && epoch.current === ticket + 1) fail(true);
    }
    return answer.ok;
  };
  return { view, busy:busy || stale, failed, send, read, scope };
}
export function useNow(running: boolean) {
  const [now, set] = useState(() => Date.now());
  useLayoutEffect(() => {
    set(Date.now());
    if (!running) return;
    const clock = setInterval(() => set(Date.now()), 1000);
    return () => clearInterval(clock);
  }, [running]);
  return now;
}
