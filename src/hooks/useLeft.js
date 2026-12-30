import { useEffect, useState } from 'react';

/** How long until then, in words; null once it has come. */
export function useLeft(endsAt) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 20000);
    return () => clearInterval(id);
  }, []);
  const minutes = Math.ceil((endsAt - now) / 60000);
  if (minutes <= 0) return null;
  const [n, unit] = minutes >= 90 ? [Math.round(minutes / 60), 'hour'] : [minutes, 'minute'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}
