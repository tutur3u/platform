import { useEffect, useState } from 'react';

const startOfDay = () => new Date().setHours(0, 0, 0, 0);

/** The start of today. It moves on at midnight, also after the Mac slept through it. */
export function useDay() {
  const [day, setDay] = useState(startOfDay);
  useEffect(() => {
    const timer = setInterval(() => setDay(startOfDay()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return day;
}
