import { useEffect, useState } from 'react';
import { api, formatIST } from './api.js';

export default function LeadList({ onOpen }) {
  const [leads, setLeads] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/leads').then(setLeads).catch((e) => setError(e.message));
  }, []);

  if (error)
    return (
      <p className="error" role="alert">
        {error}
      </p>
    );

  if (!leads)
    return (
      <section>
        <div className="page-head">
          <h1>Leads</h1>
        </div>
        <p className="sr-only" role="status">
          Loading leads...
        </p>
        <div className="skeleton-list" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="skeleton skeleton-row" />
          ))}
        </div>
      </section>
    );

  return (
    <section>
      <div className="page-head">
        <h1>
          Leads <span className="count-pill">{leads.length}</span>
        </h1>
      </div>
      {leads.length === 0 ? (
        <div className="card empty">No leads to show.</div>
      ) : (
        <table className="leads-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Team</th>
              <th scope="col">Owner</th>
              <th scope="col">Notes</th>
              <th scope="col">Received</th>
            </tr>
          </thead>
          <tbody className="stagger">
            {leads.map((lead, i) => (
              <tr key={lead.id} onClick={() => onOpen(lead.id)} style={{ '--i': Math.min(i, 12) }}>
                <td className="cell-name">
                  {/* The button gives keyboard and screen-reader access; its click bubbles to the row. */}
                  <button type="button" className="row-link">
                    {lead.name}
                  </button>
                </td>
                <td className="cell-team">
                  <span className={`tag tag-${lead.team}`}>{lead.team}</span>
                </td>
                <td className="cell-owner" data-label="Owner">
                  {lead.owner_name ?? <span className="tag tag-muted">Unassigned</span>}
                </td>
                <td className="cell-notes" data-label="Notes">
                  {lead.notes_count}
                </td>
                <td className="cell-received" data-label="Received">
                  {formatIST(lead.created_at)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
