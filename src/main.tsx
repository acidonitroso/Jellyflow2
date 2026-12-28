import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Detect Flexbox `gap` support (missing on LG webOS 4–6 / Chromium < 84)
if (typeof document !== 'undefined' && !document.documentElement.classList.contains('no-flex-gap')) {
  try {
    const probe = document.createElement('div');
    probe.style.display = 'flex';
    probe.style.flexDirection = 'column';
    probe.style.rowGap = '1px';
    probe.appendChild(document.createElement('div'));
    probe.appendChild(document.createElement('div'));
    document.documentElement.appendChild(probe);
    const supportsFlexGap = probe.scrollHeight === 1;
    probe.parentNode?.removeChild(probe);
    if (!supportsFlexGap) {
      document.documentElement.classList.add('no-flex-gap');
    }
  } catch {
    // ignore
  }
}

createRoot(document.getElementById('root')!).render(<App />);
