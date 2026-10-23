import React from 'react';
import { createRoot } from 'react-dom/client';
import './theme.css';
import App from './App.jsx';
import { ResultsView } from './components/ResultsView.jsx';
import { EngineStatusPanel, Hero } from './components/Status.jsx';

// Exported for the server-side render check.
export { App, EngineStatusPanel, Hero, ResultsView };

if (typeof document !== 'undefined') createRoot(document.getElementById('root')).render(<App />);
