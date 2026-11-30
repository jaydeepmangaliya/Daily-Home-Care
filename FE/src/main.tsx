import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './auth';
import { I18nProvider } from './i18n';
import { LocationProvider } from './location';
import { RealtimeProvider } from './realtime';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <I18nProvider>
        <LocationProvider>
          <AuthProvider>
            <RealtimeProvider>
              <App />
            </RealtimeProvider>
          </AuthProvider>
        </LocationProvider>
      </I18nProvider>
    </BrowserRouter>
  </StrictMode>,
);
