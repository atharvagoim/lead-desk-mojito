import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';

const empty = { name: '', email: '', phone: '', message: '', team: 'sales' };

export default function EnquiryForm() {
  const [form, setForm] = useState(empty);
  const [submissionId, setSubmissionId] = useState(() => crypto.randomUUID());
  const [status, setStatus] = useState('');
  const [tone, setTone] = useState(''); // only for styling the status message
  const statusRef = useRef(null);

  // On phones the message can land under the bottom navigation: bring it into view.
  useEffect(() => {
    if (!status) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    statusRef.current?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [status]);

  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setStatus('Sending...');
    setTone('pending');
    try {
      await api('/leads', { method: 'POST', body: { ...form, submission_id: submissionId } });
      setStatus('Thanks! We will be in touch.');
      setTone('success');
      setForm(empty);
      setSubmissionId(crypto.randomUUID());
    } catch (err) {
      setStatus(err.message);
      setTone('error');
    }
  }

  return (
    <section>
      <div className="page-head">
        <h1>Contact us</h1>
        <p className="muted">This is the form embedded on client websites.</p>
      </div>
      {/* noValidate keeps validation on the server, as before; type="email"/"tel" only pick the right mobile keyboard. */}
      <form className="card enquiry" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="enq-name">Name</label>
          <input id="enq-name" autoComplete="name" placeholder="Name" value={form.name} onChange={update('name')} />
        </div>
        <div className="field">
          <label htmlFor="enq-email">Email</label>
          <input id="enq-email" type="email" autoComplete="email" placeholder="Email" value={form.email} onChange={update('email')} />
        </div>
        <div className="field">
          <label htmlFor="enq-phone">
            Phone <span className="optional">(optional)</span>
          </label>
          <input id="enq-phone" type="tel" autoComplete="tel" placeholder="Phone (optional)" value={form.phone} onChange={update('phone')} />
        </div>
        <div className="field">
          <label htmlFor="enq-team">Topic</label>
          <select id="enq-team" value={form.team} onChange={update('team')}>
            <option value="sales">New project</option>
            <option value="accounts">Billing question</option>
          </select>
        </div>
        <div className="field field-wide">
          <label htmlFor="enq-message">Message</label>
          <textarea id="enq-message" placeholder="How can we help?" value={form.message} onChange={update('message')} />
        </div>
        <div className="form-actions field-wide">
          <button type="submit" className="btn btn-primary">
            Send
          </button>
          <p ref={statusRef} className={`form-status ${tone}`} role="status">
            {status}
          </p>
        </div>
      </form>
    </section>
  );
}
