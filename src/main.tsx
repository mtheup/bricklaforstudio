import {createRoot} from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import '7.css/dist/7.scoped.css';
import '7.css/dist/gui/scrollbar.css';
import { LanguageProvider } from './contexts/LanguageContext.tsx';
import { SettingsProvider } from './contexts/SettingsContext.tsx';
import { applyPlatformMeta } from './utils/platformMeta.ts';

applyPlatformMeta();

try {
  registerSW({
    immediate: true,
    onRegisterError(error) {
      console.warn('Brickla SW registration error:', error);
    },
  });
} catch {
  // Ignore when SW unsupported in restricted environments
}

createRoot(document.getElementById('root')!).render(
  <LanguageProvider>
    <SettingsProvider>
      <App />
    </SettingsProvider>
  </LanguageProvider>,
);

