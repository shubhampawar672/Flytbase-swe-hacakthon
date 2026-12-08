import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { config } from './config';
import { loadBugs } from './bugs';
import './styles.css';

async function start() {
  await loadBugs(config.apiUrl);
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void start();
