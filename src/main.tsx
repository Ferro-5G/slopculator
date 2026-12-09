import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource/geist-mono/latin-400.css';
import '@fontsource/geist-mono/latin-500.css';
import '@fontsource/geist-mono/latin-600.css';
import '@fontsource/stix-two-text/latin-400.css';
import '@fontsource/stix-two-text/latin-500.css';
import '@fontsource/stix-two-text/latin-400-italic.css';
import '@fontsource/stix-two-text/latin-500-italic.css';
import '@fontsource/stix-two-text/greek-500.css';
import '@fontsource/stix-two-text/greek-500-italic.css';
import './app/app.css';
import { App } from './app/App';
import { ErrorBoundary } from './app/ErrorBoundary';

const root = document.getElementById('app');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

// The hosted build supplies this marker. The downloadable HTML has no worker or network dependency.
if (document.querySelector('meta[name="slopculator-home"]') && window.isSecureContext && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/offline-worker.js', { scope: '/app' }).catch(() => {
    // The live app and the downloadable HTML still work when storage is blocked.
  });
}
