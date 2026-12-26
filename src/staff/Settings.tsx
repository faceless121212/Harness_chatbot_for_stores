import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiRequestError } from '../api.ts';

type KeyInfo = { name: string; label: string; purpose: string; isSet: boolean; updatedAt: string | null };

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function Settings() {
  const [keys, setKeys] = useState<KeyInfo[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [loadError, setLoadError] = useState('');

  const load = useCallback(() => {
    api<{ keys: KeyInfo[] }>('/staff/settings/keys').then(
      (r) => setKeys(r.keys),
      (err) => setLoadError(err instanceof ApiRequestError ? err.message : 'Could not load keys.'),
    );
  }, []);
  useEffect(load, [load]);

  const remove = async (name: string) => {
    if (!confirm(`Remove ${name} from .env? Features that use it will stop working.`)) return;
    await api(`/staff/settings/keys/${name}`, { method: 'DELETE' });
    setNotice(`${name} removed.`);
    load();
  };

  return (
    <div className="page">
      <h1>Settings</h1>
      <h2>API keys</h2>
      <p className="muted">
        Keys are saved to the server's <code>.env</code> file. <strong>A saved key is never shown again</strong>,
        not even to staff. To change one, enter a new value.
      </p>
      {notice && <p className="notice" role="status">{notice}</p>}
      {loadError && <p className="error">{loadError}</p>}

      {keys && (
        <table className="table keys">
          <thead>
            <tr><th>Key</th><th>Used for</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k.name}>
                <td><code>{k.name}</code><div className="muted small">{k.label}</div></td>
                <td>{k.purpose}</td>
                <td>
                  {k.isSet ? (
                    <span className="badge ok">Set{k.updatedAt ? ` · ${fmt(k.updatedAt)}` : ''}</span>
                  ) : (
                    <span className="badge">Not set</span>
                  )}
                </td>
                <td className="actions">
                  {editing === k.name ? (
                    <KeyForm
                      name={k.name}
                      onCancel={() => setEditing(null)}
                      onSaved={() => { setEditing(null); setNotice(`${k.name} saved to .env.`); load(); }}
                    />
                  ) : (
                    <>
                      <button className="btn" onClick={() => { setNotice(''); setEditing(k.name); }}>
                        {k.isSet ? 'Replace' : 'Set key'}
                      </button>
                      {k.isSet && <button className="btn ghost" onClick={() => remove(k.name)}>Remove</button>}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <AddCustomKey onSaved={(name) => { setNotice(`${name} saved to .env.`); load(); }} />

      <GeneralSettings />
    </div>
  );
}

type Setting = { name: string; label: string; help: string; value: string; default: string };

/** Non-secret settings: shown in full and editable (agent model, Braintrust project). */
function GeneralSettings() {
  const [settings, setSettings] = useState<Setting[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ name: string; text: string; ok: boolean } | null>(null);

  useEffect(() => {
    api<{ settings: Setting[] }>('/staff/settings/general').then((r) => setSettings(r.settings), () => setSettings([]));
  }, []);

  const save = async (name: string) => {
    try {
      const r = await api<{ settings: Setting[] }>(`/staff/settings/general/${name}`, { method: 'PUT', body: { value: drafts[name] } });
      setSettings(r.settings);
      setDrafts((d) => { const n = { ...d }; delete n[name]; return n; });
      setMsg({ name, text: 'Saved.', ok: true });
    } catch (err) {
      setMsg({ name, text: err instanceof ApiRequestError ? err.message : 'Could not save.', ok: false });
    }
  };

  if (!settings) return null;
  return (
    <>
      <h2>Support agent</h2>
      <p className="muted">The agent answers every customer message in the chat first. It needs <code>ANTHROPIC_API_KEY</code>; traces need <code>BRAINTRUST_API_KEY</code>.</p>
      <table className="table keys">
        <tbody>
          {settings.map((s) => {
            const draft = drafts[s.name] ?? s.value;
            return (
              <tr key={s.name}>
                <td><strong>{s.label}</strong><div className="muted small">{s.help}</div></td>
                <td>
                  <input aria-label={s.label} value={draft} onChange={(e) => setDrafts((d) => ({ ...d, [s.name]: e.target.value }))}
                    onKeyDown={(e) => { if (e.key === 'Enter') save(s.name); }} />
                  {s.value === s.default && <div className="muted small">Default</div>}
                  {msg?.name === s.name && <div className={msg.ok ? 'muted small' : 'error small'}>{msg.text}</div>}
                </td>
                <td className="actions">
                  <button className="btn" disabled={draft === s.value} onClick={() => save(s.name)}>Save</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function KeyForm({ name, onSaved, onCancel }: { name: string; onSaved: () => void; onCancel: () => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/staff/settings/keys/${name}`, { method: 'PUT', body: { value } });
      setValue('');
      onSaved();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not save the key.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="key-form" onSubmit={submit}>
      <input
        type="password"
        placeholder={`Paste ${name}`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        autoComplete="off"
        spellCheck={false}
        autoFocus
        aria-label={`New value for ${name}`}
      />
      <button className="btn primary" disabled={busy || !value.trim()}>{busy ? 'Saving…' : 'Save'}</button>
      <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function AddCustomKey({ onSaved }: { onSaved: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const clean = name.trim().toUpperCase();
    try {
      await api(`/staff/settings/keys/${encodeURIComponent(clean)}`, { method: 'PUT', body: { value } });
      setName('');
      setValue('');
      setOpen(false);
      onSaved(clean);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not save the key.');
    }
  };

  if (!open) return <button className="btn ghost add-key" onClick={() => setOpen(true)}>+ Add another key</button>;
  return (
    <form className="card add-key-form" onSubmit={submit}>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. SHIPPING_API_KEY" required /></label>
      <label>Value<input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" required /></label>
      <p className="muted small">Names must end in _KEY, _TOKEN or _SECRET.</p>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn primary">Save</button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
