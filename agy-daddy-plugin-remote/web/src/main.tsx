import { render } from 'preact';
import './styles/global.css';
import { App } from './App';

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

const root = document.getElementById('root');
if (root) {
  render(<App />, root);
  const splash = document.getElementById('agy-boot-splash');
  if (splash) {
    splash.classList.add('agy-boot-leaving');
    window.setTimeout(() => {
      splash.remove();
      document.getElementById('agy-boot-style')?.remove();
    }, 200);
  }
}
