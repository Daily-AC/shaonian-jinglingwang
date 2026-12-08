import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/tokens.css';
import './styles/game.css';
import App from './App.tsx';
import { initAssetRouter } from './utils/assetUrl.ts';

async function bootstrap(): Promise<void> {
  try {
    await initAssetRouter({ timeoutMs: 650 });
  } catch {
    // Fail open to same-origin ./assets/
  }
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void bootstrap();
