// Support chat (SPEC §7, D20): floating button bottom-right; first message opens a ticket, later ones go to it.
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { api } from '../api.ts';
import { useSession } from './session.tsx';
import { AUTHOR_LABEL, errorMessage, fmtTime, fmtDate, PHOTO_ACCEPT, TICKET_STATUS_LABEL, uploadPhoto, type Ticket } from './lib.ts';

export default function ChatWidget() {
  const { customer } = useSession();
  const [open, setOpen] = useState(false);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [hadTicket, setHadTicket] = useState(false);
  const [email, setEmail] = useState('');
  const [body, setBody] = useState('');
  const [attachments, setAttachments] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const ticketRef = useRef<Ticket | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ ticket: Ticket | null; signedIn: boolean }>('/chat');
      if (ticketRef.current && !r.ticket) setHadTicket(true);
      if (r.ticket) setHadTicket(false);
      ticketRef.current = r.ticket;
      setTicket(r.ticket);
      setLoaded(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  // A different person (sign-in/out): forget the previous ticket.
  useEffect(() => { ticketRef.current = null; setTicket(null); setHadTicket(false); setLoaded(false); }, [customer?.id]);

  // Reload when the panel opens or the signed-in customer changes; poll every 5 s while open,
  // every 1.5 s while the assistant is writing a reply.
  const typing = !!ticket?.agent_typing;
  useEffect(() => {
    if (!open) return;
    void load();
    const t = setInterval(() => { void load(); }, typing ? 1500 : 5000);
    return () => clearInterval(t);
  }, [open, load, customer?.id, typing]);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener('lacehouse:open-chat', onOpen);
    return () => window.removeEventListener('lacehouse:open-chat', onOpen);
  }, []);

  const msgCount = ticket?.messages.length ?? 0;
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgCount, open, typing]);

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true); setError(null);
    try {
      for (const f of Array.from(files)) {
        const url = await uploadPhoto(f);
        setAttachments((a) => [...a, url]);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setUploading(false);
    }
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (sending) return;
    setSending(true); setError(null);
    try {
      const needsEmail = !customer && !ticket;
      const r = await api<{ ticket: Ticket }>('/chat/messages', {
        method: 'POST',
        body: { body, attachments, ...(needsEmail ? { email } : {}) },
      });
      ticketRef.current = r.ticket;
      setTicket(r.ticket);
      setHadTicket(false);
      setBody(''); setAttachments([]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); }
  }

  const needsEmail = loaded && !customer && !ticket;

  return (
    <div className={`chat${open ? ' open' : ''}`}>
      {open && (
        <section className="chat-panel" role="dialog" aria-label="Support chat">
          <header className="chat-head">
            <div>
              <strong>Lacehouse support</strong>
              <span className="small">
                {ticket ? <>Ticket {ticket.number} · {TICKET_STATUS_LABEL[ticket.status] ?? ticket.status}</> : 'Ask us anything'}
              </span>
            </div>
            <button type="button" className="chat-x" aria-label="Close chat" onClick={() => setOpen(false)}>×</button>
          </header>

          <div className="chat-body" ref={scrollRef}>
            {!loaded && !error && <p className="muted small center">Loading…</p>}
            {loaded && !ticket && (
              <div className="chat-empty">
                {hadTicket && <p className="small notice">Your previous conversation was closed. Send a message to start a new one.</p>}
                <p><strong>Hi{customer ? `, ${customer.name.split(' ')[0]}` : ''}! 👋</strong></p>
                <p className="muted small">Questions about sizing, an order, a return or a problem with your shoes? Write to us — you can attach photos.</p>
              </div>
            )}
            {ticket?.messages.map((m, i) => {
              const prev = ticket.messages[i - 1];
              const showDay = !prev || fmtDate(prev.created_at) !== fmtDate(m.created_at);
              return (
                <div key={m.id}>
                  {showDay && <div className="chat-day">{fmtDate(m.created_at)}</div>}
                  <div className={`bubble ${m.author}`}>
                    {m.body && <p>{m.body}</p>}
                    {m.attachments.length > 0 && (
                      <div className="bubble-photos">
                        {m.attachments.map((a) => <a key={a} href={a} target="_blank" rel="noreferrer"><img src={a} alt="Attached photo" /></a>)}
                      </div>
                    )}
                    <span className="bubble-meta">{AUTHOR_LABEL[m.author] ?? m.author} · {fmtTime(m.created_at)}</span>
                  </div>
                </div>
              );
            })}
            {typing && <div className="bubble agent typing" aria-live="polite"><span className="dots"><i /><i /><i /></span><span className="sr-only">Lacehouse assistant is typing</span></div>}
          </div>

          <form className="chat-form" onSubmit={send}>
            {needsEmail && (
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Your email (so we can reply)"
                aria-label="Your email" autoComplete="email" />
            )}
            {attachments.length > 0 && (
              <div className="photo-row small-thumbs">
                {attachments.map((a) => (
                  <span key={a} className="photo-thumb">
                    <img src={a} alt="Attachment" />
                    <button type="button" aria-label="Remove photo" onClick={() => setAttachments((x) => x.filter((y) => y !== a))}>×</button>
                  </span>
                ))}
              </div>
            )}
            {error && <p className="error">{error}</p>}
            <div className="chat-input">
              <label className="chat-attach" title="Attach a photo">
                <input type="file" accept={PHOTO_ACCEPT} onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
                <span aria-hidden>{uploading ? '…' : '📎'}</span>
                <span className="sr-only">Attach a photo</span>
              </label>
              <textarea rows={1} value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={onKey} placeholder="Write a message…" aria-label="Message" />
              <button type="submit" className="btn primary sm" disabled={sending || uploading}>Send</button>
            </div>
          </form>
        </section>
      )}
      <button type="button" className="chat-fab" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={open ? 'Close support chat' : 'Open support chat'}>
        {open ? '×' : (
          <>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4h0A2.5 2.5 0 0 1 3 13.5v-8Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" transform="translate(.5 0)" /></svg>
            <span>Help</span>
          </>
        )}
      </button>
    </div>
  );
}
