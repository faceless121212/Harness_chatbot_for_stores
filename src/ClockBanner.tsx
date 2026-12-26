import { useEffect, useState } from 'react';

type ClockState = { now: string; offsetMs: number; devTools: boolean };

/** Thin banner on every page while the store clock is shifted (SPEC §13). */
export default function ClockBanner() {
  const [c, setC] = useState<ClockState | null>(null);
  useEffect(() => {
    const load = () => fetch('/api/clock').then((r) => r.json()).then(setC).catch(() => {});
    load();
    const t = setInterval(load, 15000);
    window.addEventListener('lacehouse:clock', load);
    return () => { clearInterval(t); window.removeEventListener('lacehouse:clock', load); };
  }, []);
  if (!c || c.offsetMs === 0) return null;
  const now = new Date(c.now);
  const label = now.toLocaleString('en-GB', { timeZone: 'Europe/Prague', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const days = c.offsetMs / 86400000;
  const shift = Math.abs(days) >= 1 ? `${days > 0 ? '+' : '−'}${Math.abs(days).toFixed(Math.abs(days) % 1 ? 1 : 0)} days` : `${c.offsetMs > 0 ? '+' : '−'}${Math.round(Math.abs(c.offsetMs) / 3600000)} h`;
  return (
    <div className="clock-banner" role="status">
      Store clock: <strong>{label}</strong> (shifted {shift})
    </div>
  );
}
