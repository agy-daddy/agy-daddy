import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import { apiClient } from './api/client';
import { detectInitialLocale, ensureLocaleLoaded, I18nProvider, type Locale } from './i18n';
import { ThemeProvider } from './theme/ThemeProvider';
import { App } from './App';

function handleLocaleChange(next: Locale): void {
  void apiClient.setHostLocale(next).catch(() => {});
}

const rootEl = document.getElementById('root');
if (rootEl) {
  const initialLocale = detectInitialLocale();
  void ensureLocaleLoaded(initialLocale)
    .catch(() => {
      // Safe fallback to English when initial dynamic locale chunk fails to load
    })
    .finally(() => {
      createRoot(rootEl).render(
        <StrictMode>
          <ThemeProvider>
            <I18nProvider onLocaleChange={handleLocaleChange}>
              <App />
            </I18nProvider>
          </ThemeProvider>
        </StrictMode>,
      );
      const splash = document.getElementById('agy-web-boot-splash');
      if (splash) {
        splash.classList.add('agy-web-boot-leaving');
        window.setTimeout(() => {
          splash.remove();
          document.getElementById('agy-web-boot-style')?.remove();
        }, 200);
      }
    });
}
