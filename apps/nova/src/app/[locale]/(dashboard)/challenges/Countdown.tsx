'use client';

import { useEffect, useRef, useState } from 'react';

interface CountdownProps {
  target: Date;
  onComplete?: () => void;
  className?: string;
}

export function Countdown({ target, onComplete, className }: CountdownProps) {
  const [timeLeft, setTimeLeft] = useState<{
    days: number;
    hours: number;
    minutes: number;
    seconds: number;
  } | null>(null);

  // Callers may pass a new Date and a new function on every render, so the
  // timer follows the target's value and calls the latest function once per
  // target.
  const targetTime = target.getTime();
  const onCompleteRef = useRef(onComplete);
  const completedTargetRef = useRef<number | null>(null);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;

    const calculateTimeLeft = () => {
      const difference = targetTime - Date.now();

      if (difference <= 0) {
        clearInterval(interval);
        setTimeLeft(null);
        if (completedTargetRef.current === targetTime) return;
        completedTargetRef.current = targetTime;
        onCompleteRef.current?.();
        return;
      }

      setTimeLeft({
        days: Math.floor(difference / (1000 * 60 * 60 * 24)),
        hours: Math.floor((difference / (1000 * 60 * 60)) % 24),
        minutes: Math.floor((difference / 1000 / 60) % 60),
        seconds: Math.floor((difference / 1000) % 60),
      });
    };

    // Update every second until the target is reached
    interval = setInterval(calculateTimeLeft, 1000);

    // Initial calculation
    calculateTimeLeft();

    return () => clearInterval(interval);
  }, [targetTime]);

  return (
    <div className={`flex gap-2 font-medium text-sm ${className}`}>
      <div className="flex flex-col items-center">
        <span className="font-bold text-lg">{timeLeft?.days ?? 0}</span>
        <span className="text-muted-foreground text-xs">days</span>
      </div>
      <div className="flex flex-col items-center">
        <span className="font-bold text-lg">
          {String(timeLeft?.hours ?? 0).padStart(2, '0')}
        </span>
        <span className="text-muted-foreground text-xs">hrs</span>
      </div>
      <div className="flex flex-col items-center">
        <span className="font-bold text-lg">
          {String(timeLeft?.minutes ?? 0).padStart(2, '0')}
        </span>
        <span className="text-muted-foreground text-xs">min</span>
      </div>
      <div className="flex flex-col items-center">
        <span className="font-bold text-lg">
          {String(timeLeft?.seconds ?? 0).padStart(2, '0')}
        </span>
        <span className="text-muted-foreground text-xs">sec</span>
      </div>
    </div>
  );
}
