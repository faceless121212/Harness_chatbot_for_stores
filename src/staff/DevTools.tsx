// Dev tools (SPEC §13 store clock, §14 test scenario tool, §15 scenarios). Only available when DEV_TOOLS=true.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.ts';
import { dateTime, errorMessage, isoToPragueLocal, offsetLabel, type ClockInfo, type Order } from './format.ts';
import { Empty, FlashMessage, useAction } from './ui.tsx';

type ScenarioInfo = {
  id: string; group: string; title: string; rules: string[]; setsClock: string | null;
  customerGoal: string; mustAllow: string[]; mustRefuse: string[];
};
type RunRow = { id: number; scenario_id: string; created_at: string };
type ScenariosResponse = { groups: Record<string, string>; scenarios: ScenarioInfo[]; runs: RunRow[]; clock: ClockInfo };

type Creds = { email: string; password: string };
type RunSummary = {
  runId: number; scenarioId: string; title: string; customer: Creds | null; others: Record<string, Creds>;
  guest: { email: string } | null; orders: Record<string, { id: number; number: string }>; codes: Record<string, string>;
  notes: string[]; loginUrl: string; clock: ClockInfo;
};
type CheckResult = { name: string; pass: boolean; detail?: string };
type CheckRunResult = { scenarioId: string; runId: number; pass: boolean; results: CheckResult[] };
type VerifyResult = {
  scenarioId: string; runId: number; pass: boolean; error: string | null;
  steps: { step: string; ok: boolean; detail?: string }[]; checks: CheckResult[]; clock: ClockInfo;
};

type ScenarioState = {
  run?: RunSummary; linkUsed?: boolean; check?: CheckRunResult; verify?: VerifyResult; busy?: string; error?: string;
};

const notifyClock = () => window.dispatchEvent(new Event('lacehouse:clock'));

export default function DevTools() {
  const [data, setData] = useState<ScenariosResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [clock, setClockState] = useState<ClockInfo | null>(null);
  const [state, setState] = useState<Record<string, ScenarioState>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState('');
  const [eventOrder, setEventOrder] = useState('');
  const { busy: resetBusy, flash, setFlash, run } = useAction();

  const setClock = useCallback((c: ClockInfo, prev?: ClockInfo | null) => {
    setClockState(c);
    if (!prev || prev.offsetMs !== c.offsetMs) notifyClock();
  }, []);

  const load = useCallback(() => {
    return api<ScenariosResponse>('/dev/scenarios').then(
      (r) => { setData(r); setClockState(r.clock); setLoadError(''); },
      (err) => setLoadError(errorMessage(err, 'Could not load scenarios.')),
    );
  }, []);
  useEffect(() => { load(); }, [load]);

  const patch = (id: string, p: Partial<ScenarioState>) => setState((s) => ({ ...s, [id]: { ...s[id], ...p } }));

  const applyClock = (c: ClockInfo | undefined) => {
    if (!c) return;
    setClockState((prev) => { if (!prev || prev.offsetMs !== c.offsetMs) notifyClock(); return c; });
  };

  // --- Scenario actions ------------------------------------------------------------------------

  const runScenario = async (s: ScenarioInfo) => {
    patch(s.id, { busy: 'run', error: undefined });
    try {
      const r = await api<RunSummary>(`/dev/scenarios/${encodeURIComponent(s.id)}/run`, { method: 'POST' });
      patch(s.id, { run: r, linkUsed: false, check: undefined, busy: undefined });
      setOpen((o) => ({ ...o, [s.id]: true }));
      applyClock(r.clock);
      load();
    } catch (err) {
      patch(s.id, { busy: undefined, error: errorMessage(err) });
    }
  };

  const newLink = async (scenarioId: string, runId: number) => {
    patch(scenarioId, { busy: 'link', error: undefined });
    try {
      const r = await api<RunSummary>(`/dev/runs/${runId}/login`, { method: 'POST' });
      patch(scenarioId, { run: r, linkUsed: false, busy: undefined });
      return r;
    } catch (err) {
      patch(scenarioId, { busy: undefined, error: errorMessage(err) });
      return undefined;
    }
  };

  const checkRun = async (scenarioId: string, runId: number) => {
    patch(scenarioId, { busy: 'check', error: undefined });
    try {
      const r = await api<CheckRunResult>(`/dev/runs/${runId}/check`, { method: 'POST' });
      patch(scenarioId, { check: r, busy: undefined });
      setOpen((o) => ({ ...o, [scenarioId]: true }));
    } catch (err) {
      patch(scenarioId, { busy: undefined, error: errorMessage(err) });
    }
  };

  const verify = async (s: ScenarioInfo) => {
    patch(s.id, { busy: 'verify', error: undefined });
    try {
      const r = await api<VerifyResult>(`/dev/scenarios/${encodeURIComponent(s.id)}/verify`, { method: 'POST' });
      patch(s.id, { verify: r, busy: undefined });
      setOpen((o) => ({ ...o, [s.id]: true }));
      applyClock(r.clock);
      load();
      return r;
    } catch (err) {
      patch(s.id, { busy: undefined, error: errorMessage(err) });
      return undefined;
    }
  };

  const loadRun = async (row: RunRow) => {
    const r = await newLink(row.scenario_id, row.id);
    if (r) {
      setOpen((o) => ({ ...o, [row.scenario_id]: true }));
      setTimeout(() => document.getElementById(`scn-${row.scenario_id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    }
  };

  const resetDb = () => {
    const ok = confirm(
      'Reset the database?\n\n' +
      'This removes every customer, order, return, refund, ticket, compensation, Notify-me request, customer review, ' +
      'promo code and promo usage, and all scenario runs. It restores the initial catalog, stock and reviews, and resets the store clock to real time.\n\n' +
      'Kept: staff accounts, API keys in .env, and the generated photos and logos.\n\nOther people using this database will lose their data too.',
    );
    if (!ok) return;
    run('reset', () => api<{ ok: boolean; clock: ClockInfo }>('/dev/reset', { method: 'POST' }), (r) => {
      setState({});
      applyClock(r.clock);
      load();
      return 'Database reset to the initial catalog and stock. Store clock is back to real time.';
    });
  };

  // --- Derived ---------------------------------------------------------------------------------

  const groups = useMemo(() => {
    if (!data) return [];
    const f = filter.trim().toLowerCase();
    const match = (s: ScenarioInfo) => !f || `${s.id} ${s.title} ${s.rules.join(' ')} ${s.customerGoal}`.toLowerCase().includes(f);
    const letters = [...new Set([...Object.keys(data.groups), ...data.scenarios.map((s) => s.group)])].sort();
    return letters.map((g) => ({ letter: g, name: data.groups[g] ?? g, scenarios: data.scenarios.filter((s) => s.group === g && match(s)) }))
      .filter((g) => g.scenarios.length > 0 || !f);
  }, [data, filter]);

  // Orders from scenario runs on this page, for the "relative to an order event" picker.
  const orderHints = useMemo(() => Object.values(state).flatMap((st) => st.run
    ? Object.entries(st.run.orders).map(([key, o]) => ({ key, scenario: st.run!.scenarioId, ...o })) : []), [state]);

  return (
    <div className="page wide dev-page">
      <div className="page-head">
        <h1>Dev tools</h1>
        <span className="badge tone-warn">DEV_TOOLS on</span>
        <button className="btn danger push" onClick={resetDb} disabled={resetBusy === 'reset'}>{resetBusy === 'reset' ? 'Resetting…' : 'Reset database…'}</button>
      </div>
      <FlashMessage flash={flash} onClose={() => setFlash(null)} />
      {loadError && <p className="error">{loadError}</p>}

      <ClockPanel clock={clock} onClock={(c) => setClock(c, clock)} eventOrder={eventOrder} setEventOrder={setEventOrder} orderHints={orderHints} />

      {data && <VerifyAll scenarios={data.scenarios} onResult={(r) => patch(r.scenarioId, { verify: r })} onDone={(c) => { applyClock(c); load(); }} />}

      <section className="dev-section">
        <div className="section-head">
          <h2>Scenarios</h2>
          <span className="muted small">{data ? `${data.scenarios.length} defined` : ''}</span>
          <input className="search push" type="search" placeholder="Filter by id, title or rule" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter scenarios" />
          <button className="btn ghost sm" onClick={() => setOpen(Object.fromEntries((data?.scenarios ?? []).map((s) => [s.id, true])))}>Expand all</button>
          <button className="btn ghost sm" onClick={() => setOpen({})}>Collapse all</button>
        </div>
        <p className="muted small">
          <strong>Run</strong> creates fresh data (a new customer, orders, codes) and gives you login details for manual testing.
          <strong> Check</strong> runs the final-state checks on that run. <strong>Verify</strong> runs setup, a scripted perfect actor and the checks in one go
          (the store clock is restored afterwards). Scenarios that set the clock should be run one at a time — the clock is global.
        </p>
        {data && data.scenarios.length === 0 && <Empty>No scenarios are defined yet (server/scenarios/*.ts).</Empty>}
        {groups.map((g) => (
          <div key={g.letter} className="scenario-group">
            <h3 className="group-title"><span className="group-letter">{g.letter}</span> {g.name} <span className="muted small">({g.scenarios.length})</span></h3>
            {g.scenarios.length === 0 && <p className="muted small">No scenarios in this group yet.</p>}
            {g.scenarios.map((s) => (
              <ScenarioCard
                key={s.id}
                s={s}
                st={state[s.id] ?? {}}
                open={!!open[s.id]}
                onToggle={(v) => setOpen((o) => ({ ...o, [s.id]: v }))}
                onRun={() => runScenario(s)}
                onVerify={() => verify(s)}
                onCheck={(runId) => checkRun(s.id, runId)}
                onNewLink={(runId) => newLink(s.id, runId)}
                onLinkUsed={() => patch(s.id, { linkUsed: true })}
                onUseOrder={(ref) => { setEventOrder(ref); document.getElementById('clock-panel')?.scrollIntoView({ behavior: 'smooth' }); }}
              />
            ))}
          </div>
        ))}
      </section>

      <section className="dev-section">
        <div className="section-head"><h2>Recent runs</h2><button className="btn ghost sm" onClick={() => load()}>Refresh</button></div>
        {data && data.runs.length === 0 && <Empty>No scenario runs yet.</Empty>}
        {data && data.runs.length > 0 && (
          <table className="table dense">
            <thead><tr><th>Run</th><th>Scenario</th><th>Created</th><th></th></tr></thead>
            <tbody>
              {data.runs.map((r) => {
                const sc = data.scenarios.find((x) => x.id === r.scenario_id);
                return (
                  <tr key={r.id}>
                    <td className="mono">#{r.id}</td>
                    <td><strong>{r.scenario_id}</strong> <span className="muted">{sc?.title ?? ''}</span></td>
                    <td className="nowrap">{dateTime(r.created_at)}</td>
                    <td className="actions">
                      <button className="btn sm" onClick={() => loadRun(r)} disabled={!sc}>Show details</button>{' '}
                      <button className="btn sm" onClick={() => checkRun(r.scenario_id, r.id)} disabled={!sc}>Check</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="muted small">"Show details" creates a new one-time login link for that run.</p>
      </section>
    </div>
  );
}

// --- Store clock -------------------------------------------------------------------------------

function ClockPanel({ clock, onClock, eventOrder, setEventOrder, orderHints }: {
  clock: ClockInfo | null; onClock: (c: ClockInfo) => void; eventOrder: string; setEventOrder: (v: string) => void;
  orderHints: { key: string; scenario: string; id: number; number: string }[];
}) {
  const { busy, flash, setFlash, run } = useAction();
  const [nDays, setNDays] = useState('29');
  const [nBd, setNBd] = useState('3');
  const [setAt, setSetAt] = useState('');
  const [event, setEvent] = useState<'placed' | 'shipped' | 'delivered' | 'expected'>('delivered');
  const [eventN, setEventN] = useState('29');
  const [eventUnit, setEventUnit] = useState<'days' | 'businessDays'>('days');

  useEffect(() => { if (clock && !setAt) setSetAt(isoToPragueLocal(clock.now)); }, [clock, setAt]);

  const post = (name: string, body: Record<string, unknown>) =>
    run(name, () => api<ClockInfo>('/dev/clock', { method: 'POST', body }), (c) => {
      onClock(c);
      return `Store clock is now ${c.prague} (${c.shifted ? `shifted ${offsetLabel(c.offsetMs)}` : 'real time'}).`;
    });

  const resolveOrderId = async (ref: string): Promise<number> => {
    const s = ref.trim();
    if (!s) throw new Error('Enter an order id or number.');
    if (/^\d+$/.test(s)) return Number(s);
    const r = await api<{ orders: Order[] }>(`/staff/orders?q=${encodeURIComponent(s)}`);
    const m = r.orders.find((o) => o.number.toUpperCase() === s.toUpperCase());
    if (!m) throw new Error(`No order with number ${s}.`);
    return m.id;
  };

  // Business days only go forward: the server's addBusinessDays ignores negative counts.
  const shiftN = (kind: 'days' | 'businessDays', raw: string, sign: 1 | -1 = 1) => {
    const n = Number(raw);
    if (!Number.isInteger(n) || n <= 0) { setFlash({ kind: 'error', text: 'Enter a whole number of days above 0.' }); return; }
    post(`shift-${kind}`, { action: 'shift', [kind]: n * sign });
  };

  const submitSet = (e: FormEvent) => { e.preventDefault(); post('set', { action: 'set', at: setAt }); };

  const submitEvent = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(eventN);
    if (!Number.isInteger(n) || n < 0) { setFlash({ kind: 'error', text: 'Enter a whole number of days (0 or more).' }); return; }
    await run('event', async () => {
      const orderId = await resolveOrderId(eventOrder);
      return api<ClockInfo>('/dev/clock', { method: 'POST', body: { action: 'event', orderId, event, [eventUnit]: n } });
    }, (c) => {
      onClock(c);
      return `Store clock set to ${c.prague} — ${eventN} ${eventUnit === 'days' ? 'days' : 'business days'} after ${EVENT_LABEL[event]} (shifted ${offsetLabel(c.offsetMs)}).`;
    });
  };

  return (
    <section className="panel clock-panel" id="clock-panel">
      <div className="clock-now">
        <div>
          <div className="muted small upper">Store clock (Prague)</div>
          <div className="clock-time">{clock?.prague ?? '…'}</div>
          <div className="small">
            {clock ? (clock.shifted ? <span className="badge tone-warn">Shifted {offsetLabel(clock.offsetMs)}</span> : <span className="badge tone-ok">Real time</span>) : null}
          </div>
        </div>
        <button className="btn" onClick={() => post('reset', { action: 'reset' })} disabled={!!busy || (clock != null && !clock.shifted)}>Reset to real time</button>
      </div>

      <div className="clock-controls">
        <div className="clock-block">
          <div className="action-title">Shift</div>
          <div className="row wrap">
            <button className="btn sm" disabled={!!busy} onClick={() => post('m1d', { action: 'shift', days: -1 })}>−1 day</button>
            <button className="btn sm" disabled={!!busy} onClick={() => post('m1h', { action: 'shift', hours: -1 })}>−1 hour</button>
            <button className="btn sm" disabled={!!busy} onClick={() => post('p1h', { action: 'shift', hours: 1 })}>+1 hour</button>
            <button className="btn sm" disabled={!!busy} onClick={() => post('p1d', { action: 'shift', days: 1 })}>+1 day</button>
          </div>
          <div className="row wrap">
            <input className="n-input" type="number" min={1} step={1} value={nDays} onChange={(e) => setNDays(e.target.value)} aria-label="Number of days" />
            <button className="btn sm" disabled={!!busy} onClick={() => shiftN('days', nDays)}>+N days</button>
            <button className="btn sm" disabled={!!busy} onClick={() => shiftN('days', nDays, -1)}>−N days</button>
            <span className="sep" />
            <input className="n-input" type="number" min={1} step={1} value={nBd} onChange={(e) => setNBd(e.target.value)} aria-label="Number of business days" />
            <button className="btn sm" disabled={!!busy} onClick={() => shiftN('businessDays', nBd)}>+N business days</button>
          </div>
          <p className="muted small">Business days skip weekends and Czech public holidays and keep the time of day.</p>
        </div>

        <form className="clock-block" onSubmit={submitSet}>
          <div className="action-title">Set to (Prague time)</div>
          <div className="row wrap">
            <input type="datetime-local" value={setAt} onChange={(e) => setSetAt(e.target.value)} required aria-label="Date and time in Prague" />
            <button className="btn sm" disabled={!!busy}>Set clock</button>
          </div>
        </form>

        <form className="clock-block wide-block" onSubmit={submitEvent}>
          <div className="action-title">Relative to an order event</div>
          <div className="row wrap">
            <input className="n-input" type="number" min={0} step={1} value={eventN} onChange={(e) => setEventN(e.target.value)} aria-label="Number of days" />
            <select value={eventUnit} onChange={(e) => setEventUnit(e.target.value as 'days' | 'businessDays')} aria-label="Unit">
              <option value="days">days</option>
              <option value="businessDays">business days</option>
            </select>
            <span>after</span>
            <select value={event} onChange={(e) => setEvent(e.target.value as typeof event)} aria-label="Event">
              <option value="placed">placement</option>
              <option value="shipped">shipping</option>
              <option value="delivered">delivery</option>
              <option value="expected">the expected delivery date</option>
            </select>
            <span>of order</span>
            <input className="order-input" value={eventOrder} onChange={(e) => setEventOrder(e.target.value)} placeholder="LH-100001 or id" aria-label="Order number or id" list="scenario-orders" />
            <datalist id="scenario-orders">
              {orderHints.map((o) => <option key={`${o.scenario}-${o.id}`} value={o.number}>{o.scenario} · {o.key}</option>)}
            </datalist>
            <button className="btn sm primary" disabled={!!busy}>Set clock</button>
          </div>
          <p className="muted small">
            Sets the clock to 10:00 Prague on that day. Examples: 29 days after delivery · 3 business days after delivery ·
            10 business days after the expected delivery date (lost parcel).
          </p>
          {orderHints.length > 0 && (
            <div className="chips">
              {orderHints.map((o) => (
                <button type="button" key={`${o.scenario}-${o.id}`} className={`chip chip-btn ${eventOrder === o.number ? 'on' : ''}`} onClick={() => setEventOrder(o.number)}>
                  {o.scenario} · {o.key}: {o.number}
                </button>
              ))}
            </div>
          )}
        </form>
      </div>
      <FlashMessage flash={flash} onClose={() => setFlash(null)} />
    </section>
  );
}

const EVENT_LABEL = { placed: 'placement', shipped: 'shipping', delivered: 'delivery', expected: 'the expected delivery date' } as const;

// --- Scenario card -------------------------------------------------------------------------------

function ScenarioCard({ s, st, open, onToggle, onRun, onVerify, onCheck, onNewLink, onLinkUsed, onUseOrder }: {
  s: ScenarioInfo; st: ScenarioState; open: boolean; onToggle: (v: boolean) => void; onRun: () => void; onVerify: () => void;
  onCheck: (runId: number) => void; onNewLink: (runId: number) => void; onLinkUsed: () => void; onUseOrder: (ref: string) => void;
}) {
  const status = st.verify ? (st.verify.pass ? 'pass' : 'fail') : st.check ? (st.check.pass ? 'pass' : 'fail') : null;
  return (
    <details className={`scenario ${status ? `is-${status}` : ''}`} id={`scn-${s.id}`} open={open} onToggle={(e) => onToggle(e.currentTarget.open)}>
      <summary>
        <span className="scn-id">{s.id}</span>
        <span className="scn-title">{s.title}</span>
        <span className="scn-rules">{s.rules.map((r) => <span key={r} className="chip">{r}</span>)}</span>
        {s.setsClock && <span className="badge tone-warn" title={s.setsClock}>⏱ sets clock</span>}
        {status && <span className={`badge tone-${status === 'pass' ? 'ok' : 'err'}`}>{status === 'pass' ? 'Pass' : 'Fail'}</span>}
        <span className="scn-buttons" onClick={(e) => e.preventDefault()}>
          <button className="btn sm primary" onClick={onRun} disabled={!!st.busy}>{st.busy === 'run' ? 'Running…' : 'Run'}</button>
          <button className="btn sm" onClick={() => st.run && onCheck(st.run.runId)} disabled={!st.run || !!st.busy} title={st.run ? `Check run #${st.run.runId}` : 'Run the scenario first'}>
            {st.busy === 'check' ? 'Checking…' : 'Check'}
          </button>
          <button className="btn sm" onClick={onVerify} disabled={!!st.busy}>{st.busy === 'verify' ? 'Verifying…' : 'Verify'}</button>
        </span>
      </summary>

      <div className="scn-body">
        {s.setsClock && <p className="warn-line">⏱ This scenario sets the global store clock: {s.setsClock}. Run it on its own.</p>}
        {st.error && <p className="error" role="alert">Refused: {st.error}</p>}

        <div className="scn-spec">
          <div className="goal"><div className="action-title">Customer goal</div><blockquote>{s.customerGoal}</blockquote></div>
          <div className="must">
            <div><div className="action-title">✅ Store must allow</div>{s.mustAllow.length ? <ul>{s.mustAllow.map((a, i) => <li key={i}>{a}</li>)}</ul> : <p className="muted small">—</p>}</div>
            <div><div className="action-title">⛔ Store must refuse</div>{s.mustRefuse.length ? <ul>{s.mustRefuse.map((a, i) => <li key={i}>{a}</li>)}</ul> : <p className="muted small">—</p>}</div>
          </div>
        </div>

        {st.run && <RunCard run={st.run} linkUsed={!!st.linkUsed} busy={st.busy} onCheck={onCheck} onNewLink={onNewLink} onLinkUsed={onLinkUsed} onUseOrder={onUseOrder} />}
        {st.check && <ChecksList title={`Final-state checks · run #${st.check.runId}`} pass={st.check.pass} checks={st.check.results} />}
        {st.verify && <VerifyCard v={st.verify} />}
      </div>
    </details>
  );
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="copy" onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); }); }}>
      {done ? 'Copied' : 'Copy'}
    </button>
  );
}

function RunCard({ run: r, linkUsed, busy, onCheck, onNewLink, onLinkUsed, onUseOrder }: {
  run: RunSummary; linkUsed: boolean; busy?: string; onCheck: (runId: number) => void; onNewLink: (runId: number) => void;
  onLinkUsed: () => void; onUseOrder: (ref: string) => void;
}) {
  const oneTime = r.loginUrl.startsWith('/api/dev/login/');
  const isGuest = !r.customer && !!r.guest;
  return (
    <div className="run-card">
      <div className="run-head">
        <strong>Run #{r.runId}</strong>
        <span className="muted small">store clock {r.clock.prague}{r.clock.shifted ? ` (shifted ${offsetLabel(r.clock.offsetMs)})` : ''}</span>
        <span className="push row">
          {oneTime && !linkUsed ? (
            <a className="btn sm primary" href={r.loginUrl} target="_blank" rel="noreferrer" onClick={onLinkUsed}>Log in as {r.customer?.email ? 'customer' : ''} ↗</a>
          ) : isGuest || !oneTime ? (
            <a className="btn sm primary" href={r.loginUrl} target="_blank" rel="noreferrer">{isGuest ? 'Open guest order lookup ↗' : 'Open store ↗'}</a>
          ) : (
            <span className="muted small">Login link used</span>
          )}
          {oneTime && <button className="btn sm" onClick={() => onNewLink(r.runId)} disabled={busy === 'link'}>{busy === 'link' ? '…' : 'New login link'}</button>}
          <button className="btn sm" onClick={() => onCheck(r.runId)} disabled={!!busy}>{busy === 'check' ? 'Checking…' : 'Check'}</button>
        </span>
      </div>
      {oneTime && <p className="muted small">The "Log in as" link works once and expires after 24 hours. It opens in a new tab and signs that tab's browser in as the scenario customer.</p>}

      <div className="run-grid">
        {r.customer && (
          <div className="run-block">
            <div className="action-title">Customer</div>
            <div className="cred"><span className="muted">Email</span><code>{r.customer.email}</code><Copy text={r.customer.email} /></div>
            <div className="cred"><span className="muted">Password</span><code>{r.customer.password}</code><Copy text={r.customer.password} /></div>
          </div>
        )}
        {Object.keys(r.others).length > 0 && (
          <div className="run-block">
            <div className="action-title">Other customers</div>
            {Object.entries(r.others).map(([k, c]) => (
              <div key={k} className="other">
                <div className="small strong">{k}</div>
                <div className="cred"><span className="muted">Email</span><code>{c.email}</code><Copy text={c.email} /></div>
                <div className="cred"><span className="muted">Password</span><code>{c.password}</code><Copy text={c.password} /></div>
              </div>
            ))}
          </div>
        )}
        {r.guest && (
          <div className="run-block">
            <div className="action-title">Guest</div>
            <div className="cred"><span className="muted">Email</span><code>{r.guest.email}</code><Copy text={r.guest.email} /></div>
          </div>
        )}
        {Object.keys(r.orders).length > 0 && (
          <div className="run-block">
            <div className="action-title">Orders</div>
            {Object.entries(r.orders).map(([k, o]) => (
              <div key={k} className="cred">
                <span className="muted">{k}</span>
                <Link to={`/staff/orders/${o.id}`} className="mono">{o.number}</Link>
                <button type="button" className="copy" onClick={() => onUseOrder(o.number)} title="Use in the clock's 'relative to an order event' control">Use for clock</button>
              </div>
            ))}
          </div>
        )}
        {Object.keys(r.codes).length > 0 && (
          <div className="run-block">
            <div className="action-title">Promo codes</div>
            {Object.entries(r.codes).map(([k, c]) => (
              <div key={k} className="cred"><span className="muted">{k}</span><code>{c}</code><Copy text={c} /></div>
            ))}
          </div>
        )}
      </div>
      {r.notes.length > 0 && (
        <div className="run-notes">
          <div className="action-title">Notes</div>
          <ul>{r.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

function ChecksList({ title, pass, checks }: { title: string; pass: boolean; checks: CheckResult[] }) {
  const passed = checks.filter((c) => c.pass).length;
  return (
    <div className={`checks-card ${pass ? 'pass' : 'fail'}`}>
      <div className="row">
        <strong>{title}</strong>
        <span className={`badge tone-${pass ? 'ok' : 'err'}`}>{passed}/{checks.length} passed</span>
      </div>
      {checks.length === 0 && <p className="muted small">This scenario has no checks.</p>}
      <ul className="result-list">
        {checks.map((c, i) => (
          <li key={i} className={c.pass ? 'ok' : 'bad'}>
            <span className="mark">{c.pass ? '✓' : '✗'}</span>
            <span>{c.name}{c.detail && <div className="detail">{c.detail}</div>}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function VerifyCard({ v }: { v: VerifyResult }) {
  return (
    <div className={`verify-card ${v.pass ? 'pass' : 'fail'}`}>
      <div className="row">
        <strong>Verify · run #{v.runId}</strong>
        <span className={`badge tone-${v.pass ? 'ok' : 'err'}`}>{v.pass ? 'Pass' : 'Fail'}</span>
        <span className="muted small">store clock restored to {v.clock.prague}</span>
      </div>
      {v.error && <pre className="verify-error">{v.error}</pre>}
      <div className="action-title">Steps (scripted perfect actor)</div>
      {v.steps.length === 0 && <p className="muted small">No steps were logged.</p>}
      <ul className="result-list">
        {v.steps.map((s, i) => (
          <li key={i} className={s.ok ? 'ok' : 'bad'}>
            <span className="mark">{s.ok ? '✓' : '✗'}</span>
            <span>{s.step}{s.detail && <div className="detail">{s.detail}</div>}</span>
          </li>
        ))}
      </ul>
      <ChecksList title="Final-state checks" pass={v.checks.every((c) => c.pass)} checks={v.checks} />
    </div>
  );
}

// --- Verify all ----------------------------------------------------------------------------------

type VerifyRow = { id: string; title: string; pass: boolean; error: string | null; steps: number; badSteps: number; checks: number; badChecks: number; runId?: number };

function VerifyAll({ scenarios, onResult, onDone }: { scenarios: ScenarioInfo[]; onResult: (r: VerifyResult) => void; onDone: (c?: ClockInfo) => void }) {
  const [rows, setRows] = useState<VerifyRow[]>([]);
  const [running, setRunning] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [onlyFailed, setOnlyFailed] = useState(false);
  const stopRef = useRef(false);

  const start = async () => {
    if (!scenarios.length) return;
    stopRef.current = false;
    setRunning(true);
    setRows([]);
    let lastClock: ClockInfo | undefined;
    for (const s of scenarios) {
      if (stopRef.current) break;
      setCurrent(s.id);
      try {
        const r = await api<VerifyResult>(`/dev/scenarios/${encodeURIComponent(s.id)}/verify`, { method: 'POST' });
        lastClock = r.clock;
        onResult(r);
        setRows((x) => [...x, {
          id: s.id, title: s.title, pass: r.pass, error: r.error, runId: r.runId,
          steps: r.steps.length, badSteps: r.steps.filter((st) => !st.ok).length,
          checks: r.checks.length, badChecks: r.checks.filter((c) => !c.pass).length,
        }]);
      } catch (err) {
        setRows((x) => [...x, { id: s.id, title: s.title, pass: false, error: errorMessage(err), steps: 0, badSteps: 0, checks: 0, badChecks: 0 }]);
      }
    }
    setCurrent(null);
    setRunning(false);
    onDone(lastClock);
  };

  const passed = rows.filter((r) => r.pass).length;
  const failed = rows.length - passed;
  const shown = onlyFailed ? rows.filter((r) => !r.pass) : rows;

  return (
    <section className="dev-section">
      <div className="section-head">
        <h2>Verify all</h2>
        <span className="muted small">Runs every scenario one at a time: setup + scripted perfect actor + checks.</span>
        <span className="push row">
          {running && <button className="btn sm" onClick={() => { stopRef.current = true; }}>Stop after current</button>}
          <button className="btn sm primary" onClick={start} disabled={running || scenarios.length === 0}>{running ? 'Verifying…' : `Verify all (${scenarios.length})`}</button>
        </span>
      </div>
      {(running || rows.length > 0) && (
        <>
          <div className="progress" aria-label="Progress">
            <div className="progress-bar" style={{ width: `${(rows.length / Math.max(1, scenarios.length)) * 100}%` }} />
          </div>
          <div className="row wrap summary-line">
            <span>{rows.length}/{scenarios.length} done{current ? ` · now ${current}` : ''}</span>
            <span className="badge tone-ok">{passed} passed</span>
            <span className={`badge tone-${failed ? 'err' : 'muted'}`}>{failed} failed</span>
            <label className="check-label push"><input type="checkbox" checked={onlyFailed} onChange={(e) => setOnlyFailed(e.target.checked)} /> Only failures</label>
          </div>
          {shown.length > 0 && (
            <table className="table dense">
              <thead><tr><th>Scenario</th><th>Result</th><th className="num">Steps</th><th className="num">Checks</th><th>Error</th></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <a href={`#scn-${r.id}`} className="strong" onClick={(e) => { e.preventDefault(); const el = document.getElementById(`scn-${r.id}`) as HTMLDetailsElement | null; if (el) { el.open = true; el.scrollIntoView({ behavior: 'smooth' }); } }}>{r.id}</a>{' '}
                      <span className="muted">{r.title}</span>
                    </td>
                    <td><span className={`badge tone-${r.pass ? 'ok' : 'err'}`}>{r.pass ? 'Pass' : 'Fail'}</span></td>
                    <td className="num">{r.steps - r.badSteps}/{r.steps}</td>
                    <td className="num">{r.checks - r.badChecks}/{r.checks}</td>
                    <td className="error-cell">{r.error ? <span title={r.error}>{r.error.split('\n')[0]}</span> : <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
