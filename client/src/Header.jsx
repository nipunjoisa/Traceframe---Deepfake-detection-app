import React, { useEffect, useState } from 'react';

// The owner's logo (24 Nov 2026), cropped to the shield; served from client/public.
const Brand = () => <img className="brand-logo" src="/logo.png" alt="" width="32" height="32" />;

export function Header({ home, onGo, onHome }) {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme || 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('theme', theme); } catch (e) { /* storage unavailable */ }
  }, [theme]);
  const link = (i) => (e) => { e.preventDefault(); onGo(i); };
  return (
    <>
      <div className="header-blur" aria-hidden="true" />
      <header className="site-header">
        <a href="/" className="brand" onClick={(e) => { e.preventDefault(); onHome(); }}>
          <Brand /><span>TraceFrame</span>
        </a>
        <nav className="nav-links t-label" aria-label="Primary">
          <a className="nav-link" href="/#how" onClick={link(1)}>How it works</a>
          <a className="nav-link" href="/#analyze" onClick={link(2)}>Analyze</a>
          <button className="theme-toggle" type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} title="Toggle dark / light mode">
            <svg className="i-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.9 1.9M16.8 16.8l1.9 1.9M18.7 5.3l-1.9 1.9M7.2 16.8l-1.9 1.9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
            <svg className="i-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
          </button>
          {home && <a className="btn-primary" href="/#analyze" onClick={link(2)}>Analyze a clip</a>}
        </nav>
      </header>
    </>
  );
}
