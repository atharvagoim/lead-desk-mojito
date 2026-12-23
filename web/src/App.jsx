import { useEffect, useRef, useState } from 'react';
import { api, getUser, setUser } from './api.js';
import Dashboard from './Dashboard.jsx';
import LeadList from './LeadList.jsx';
import LeadDetail from './LeadDetail.jsx';
import EnquiryForm from './EnquiryForm.jsx';

const icon = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };

const NAV = [
  {
    name: 'dashboard',
    label: 'Dashboard',
    icon: (
      <svg {...icon}>
        <rect x="3" y="3" width="7" height="9" rx="2" />
        <rect x="14" y="3" width="7" height="5" rx="2" />
        <rect x="14" y="12" width="7" height="9" rx="2" />
        <rect x="3" y="16" width="7" height="5" rx="2" />
      </svg>
    ),
  },
  {
    name: 'leads',
    label: 'Leads',
    icon: (
      <svg {...icon}>
        <path d="M8 6h13M8 12h13M8 18h13" />
        <circle cx="3.5" cy="6" r="1" />
        <circle cx="3.5" cy="12" r="1" />
        <circle cx="3.5" cy="18" r="1" />
      </svg>
    ),
  },
  {
    name: 'form',
    label: 'Enquiry form',
    icon: (
      <svg {...icon}>
        <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z" />
        <path d="M13.5 6.5l4 4" />
      </svg>
    ),
  },
];

export default function App() {
  const [users, setUsers] = useState([]);
  const [userId, setUserId] = useState(getUser());
  const [page, setPage] = useState({ name: 'dashboard' });
  const mainRef = useRef(null);
  const firstRender = useRef(true);

  useEffect(() => {
    api('/users').then(setUsers).catch(() => setUsers([]));
  }, []);

  // After moving to another page, start at the top and move keyboard/screen-reader focus to it.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    window.scrollTo(0, 0);
    mainRef.current?.focus({ preventScroll: true });
  }, [page]);

  function switchUser(id) {
    setUser(id);
    setUserId(id);
    setPage({ name: 'leads' });
  }

  const current = page.name === 'lead' ? 'leads' : page.name;

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          Lead Desk
        </div>
        <nav className="nav" aria-label="Main">
          {NAV.map((item) => (
            <button
              key={item.name}
              type="button"
              className="nav-item"
              aria-current={current === item.name ? 'page' : undefined}
              onClick={() => setPage({ name: item.name })}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        <label className="user-select">
          <span className="user-select-label">Signed in as</span>
          <select value={userId} onChange={(e) => switchUser(Number(e.target.value))}>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.role}, {u.team})
              </option>
            ))}
          </select>
        </label>
      </header>
      <main id="main" ref={mainRef} tabIndex={-1}>
        <div className="page" key={`${page.name}-${page.id ?? ''}`}>
          {page.name === 'dashboard' && <Dashboard />}
          {page.name === 'leads' && <LeadList key={userId} onOpen={(id) => setPage({ name: 'lead', id })} />}
          {page.name === 'lead' && <LeadDetail id={page.id} onBack={() => setPage({ name: 'leads' })} />}
          {page.name === 'form' && <EnquiryForm />}
        </div>
      </main>
    </div>
  );
}
