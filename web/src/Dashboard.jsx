import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';

// Counts up from the last shown value to the new one. Shows the value at once if the
// visitor prefers reduced motion.
function useCountUp(value, duration = 300) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);

  useEffect(() => {
    if (value == null) return undefined;
    const start = from.current;
    from.current = value;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || start === value) {
      setShown(value);
      return undefined;
    }
    let frame;
    const began = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - began) / duration);
      setShown(Math.round(start + (value - start) * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  return shown;
}

export default function Dashboard() {
  const [stats, setStats] = useState(null);
  const [digest, setDigest] = useState(null);
  const [error, setError] = useState('');
  const leadsToday = useCountUp(stats?.leadsToday);

  useEffect(() => {
    const load = () => api('/stats').then(setStats).catch((e) => setError(e.message));
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, []);

  async function sendDigest() {
    setError('');
    try {
      setDigest(await api('/internal/digest', { method: 'POST' }));
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <section>
      <div className="page-head">
        <h1>Dashboard</h1>
        <p className="muted">Refreshes every 10 seconds.</p>
      </div>
      <div className="dash-grid">
        <div className="card stat-card">
          <span className="stat-label">Leads today</span>
          {stats ? (
            <>
              <strong className="stat-number" aria-hidden="true">
                {leadsToday}
              </strong>
              <span className="sr-only">{stats.leadsToday}</span>
            </>
          ) : (
            <>
              <span className="skeleton skeleton-number" aria-hidden="true" />
              <span className="sr-only">Loading</span>
            </>
          )}
          <span className="stat-caption">Since midnight IST</span>
        </div>
        <div className="card summary-card">
          <h2>Yesterday's summary</h2>
          <p>Emails the sales head a summary of yesterday's leads.</p>
          <button type="button" className="btn btn-lime" onClick={sendDigest}>
            Send yesterday's summary now
          </button>
          <div role="status">
            {digest && (
              <p className="summary-result">
                Summary for {digest.date}: {digest.count} leads.
              </p>
            )}
          </div>
        </div>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
