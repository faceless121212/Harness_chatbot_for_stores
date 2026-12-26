// Small shared building blocks for the staff panel.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { errorCode, errorMessage, ORDER_STATUS_LABEL, RETURN_STATUS_LABEL, label } from './format.ts';

export type Flash = { kind: 'ok' | 'error'; text: string; detail?: string | null; code?: string | null } | null;

/** Runs staff actions one at a time and keeps the server's message (success or refusal). */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash>(null);
  const run = useCallback(async <T,>(name: string, fn: () => Promise<T>, success?: (r: T) => string | { text: string; detail?: string | null }) => {
    setBusy(name);
    setFlash(null);
    try {
      const r = await fn();
      if (success) {
        const s = success(r);
        setFlash(typeof s === 'string' ? { kind: 'ok', text: s } : { kind: 'ok', ...s });
      }
      return r;
    } catch (err) {
      setFlash({ kind: 'error', text: errorMessage(err), code: errorCode(err) });
      return undefined;
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, flash, setFlash, run };
}

export function FlashMessage({ flash, onClose }: { flash: Flash; onClose?: () => void }) {
  if (!flash) return null;
  return (
    <div className={`flash ${flash.kind}`} role={flash.kind === 'error' ? 'alert' : 'status'}>
      <div>
        <strong>{flash.kind === 'error' ? 'Refused: ' : ''}</strong>{flash.text}
        {flash.code && <code className="flash-code">{flash.code}</code>}
        {flash.detail && <div className="flash-detail">{flash.detail}</div>}
      </div>
      {onClose && <button className="flash-close" onClick={onClose} aria-label="Dismiss">×</button>}
    </div>
  );
}

const ORDER_TONE: Record<string, string> = {
  placed: 'info', shipped: 'violet', delivered: 'ok', lost: 'err', cancelled: 'muted', partially_cancelled: 'warn',
};
export function OrderStatus({ status }: { status: string }) {
  return <span className={`badge tone-${ORDER_TONE[status] ?? 'muted'}`}>{label(ORDER_STATUS_LABEL, status)}</span>;
}

const RETURN_TONE: Record<string, string> = { requested: 'info', received: 'violet', checked: 'warn', refunded: 'ok' };
export function ReturnStatus({ status }: { status: string }) {
  return <span className={`badge tone-${RETURN_TONE[status] ?? 'muted'}`}>{label(RETURN_STATUS_LABEL, status)}</span>;
}

const TICKET_TONE: Record<string, string> = { open: 'info', pending: 'warn', closed: 'muted' };
export function TicketStatus({ status }: { status: string }) {
  return <span className={`badge tone-${TICKET_TONE[status] ?? 'muted'}`}>{status[0].toUpperCase() + status.slice(1)}</span>;
}

export function RefundStatus({ status }: { status: string }) {
  return <span className={`badge tone-${status === 'completed' ? 'ok' : 'warn'}`}>{status === 'completed' ? 'Completed' : 'Pending'}</span>;
}

export function GuestBadge() {
  return <span className="badge tone-outline" title="Ordered without an account">Guest</span>;
}

export function LateBadge() {
  return <span className="badge tone-err" title="Transit damage reported more than 3 business days after delivery (§5.8)">Late</span>;
}

/** "Due Thu 21 Jan 2027 · 12 days left" for a claim's 30-day answer deadline. */
export function DueLabel({ dueAt, closed, nowMs }: { dueAt: string | null; closed?: boolean; nowMs: number }) {
  if (!dueAt) return null;
  const msLeft = new Date(dueAt).getTime() - nowMs;
  const days = Math.ceil(msLeft / 86400000);
  const text = new Date(dueAt).toLocaleDateString('en-GB', { timeZone: 'Europe/Prague', day: 'numeric', month: 'short', year: 'numeric' });
  const tone = closed ? 'muted' : days < 0 ? 'err' : days <= 5 ? 'warn' : 'muted';
  return (
    <span className={`due tone-text-${tone}`} title="Staff answer a claim within 30 days (§5.8). Counted against the store clock.">
      Answer due {text}
      {!closed && <> · {days < 0 ? `${-days} d overdue` : days === 0 ? 'today' : `${days} d left`}</>}
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** Current store time in ms (real time + the store clock offset, SPEC §13). Follows /dev clock changes. */
export function useStoreNow(): number {
  const [offset, setOffset] = useState(0);
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const load = () => fetch('/api/clock').then((r) => r.json()).then((c: { offsetMs: number }) => { setOffset(c.offsetMs ?? 0); setTick(Date.now()); }).catch(() => {});
    load();
    const t = setInterval(() => setTick(Date.now()), 30000);
    window.addEventListener('lacehouse:clock', load);
    return () => { clearInterval(t); window.removeEventListener('lacehouse:clock', load); };
  }, []);
  return tick + offset;
}
