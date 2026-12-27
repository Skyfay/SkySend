import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";

/** The time, kept up to date while the screen is in front. */
export function useNow(every: number): number {
  const focused = useIsFocused();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!focused) return;
    const update = () => setNow(Date.now());
    const first = setTimeout(update, 0);
    const timer = setInterval(update, every);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [focused, every]);
  return now;
}
