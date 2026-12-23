import { useEffect, useState } from 'react';
import { api, formatIST } from './api.js';

function BackButton({ onBack }) {
  return (
    <button type="button" className="btn btn-ghost back" onClick={onBack}>
      <span aria-hidden="true">←</span> Back to leads
    </button>
  );
}

export default function LeadDetail({ id, onBack }) {
  const [lead, setLead] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  const load = () => api(`/leads/${id}`).then(setLead).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [id]);

  async function addNote(e) {
    e.preventDefault();
    try {
      await api(`/leads/${id}/notes`, { method: 'POST', body: { text } });
      setText('');
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  if (error)
    return (
      <section>
        <BackButton onBack={onBack} />
        <p className="error" role="alert">
          {error}
        </p>
      </section>
    );

  if (!lead)
    return (
      <section>
        <BackButton onBack={onBack} />
        <p className="sr-only" role="status">
          Loading...
        </p>
        <div className="card" aria-hidden="true">
          <div className="skeleton skeleton-title" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-block" />
        </div>
      </section>
    );

  return (
    <section>
      <BackButton onBack={onBack} />
      <article className="card lead-card">
        <div className="lead-head">
          <h1>{lead.name}</h1>
          <span className={`tag tag-${lead.team}`}>{lead.team}</span>
        </div>
        <dl className="meta">
          <div>
            <dt>Email</dt>
            <dd>{lead.email}</dd>
          </div>
          {lead.phone && (
            <div>
              <dt>Phone</dt>
              <dd>{lead.phone}</dd>
            </div>
          )}
          <div>
            <dt>Received</dt>
            <dd>{formatIST(lead.created_at)}</dd>
          </div>
        </dl>
        <blockquote>{lead.message}</blockquote>
      </article>

      <section className="card notes-card" aria-labelledby="notes-heading">
        <h2 id="notes-heading">
          Notes <span className="count-pill">{lead.notes.length}</span>
        </h2>
        {lead.notes.length === 0 && <p className="muted">No notes yet.</p>}
        <ul className="notes stagger">
          {lead.notes.map((n, i) => (
            <li key={n.id} style={{ '--i': Math.min(i, 12) }}>
              <p>{n.text}</p>
              <small>
                {n.author}, {formatIST(n.created_at)}
              </small>
            </li>
          ))}
        </ul>
        <form className="note-form" onSubmit={addNote}>
          <label htmlFor="note-text">Add a note</label>
          <textarea id="note-text" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a note" />
          <button type="submit" className="btn btn-primary">
            Add note
          </button>
        </form>
      </section>
    </section>
  );
}
