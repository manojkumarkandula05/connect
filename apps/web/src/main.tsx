import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { registerServiceWorker } from './lib/push';
import { reloadForUpdate } from './lib/chunks';

// A file of an older version went missing after an update: reload once to get the new one.
window.addEventListener('vite:preloadError', (e) => {
  if (reloadForUpdate()) e.preventDefault();
});

void registerServiceWorker();

/**
 * Keeps the app exactly as tall as the visible area. When the phone keyboard opens, browsers that
 * don't resize the page (iPhone Safari) would otherwise slide the whole app up and push the chat
 * header off the screen; instead the app shrinks to the space above the keyboard and stays put.
 */
const vv = window.visualViewport;
if (vv) {
  const fit = () => {
    if (vv.scale > 1.01) return; // pinch-zoomed: leave it alone
    document.documentElement.style.setProperty('--app-h', `${Math.round(vv.height)}px`);
    if (window.scrollY || document.documentElement.scrollTop) window.scrollTo(0, 0);
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  fit();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
