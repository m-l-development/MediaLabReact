/* ConnectHub – felles innloggingsside. Eneste side som kan åpnes uten innlogging (se middleware.js). */
import '@ml/i18n.js';
import '@ml/theme.js';
import '../../shared/ml-update.js';
import React from 'react';
import { createRoot } from 'react-dom/client';
import LoginPage from './LoginPage.jsx';

/* Innloggingssiden vises når ingen er logget inn: skybilder fra forrige bruker (web/src/services/file-cache.ts) fjernes. */
try { if (typeof caches !== 'undefined') caches.delete('ch-files-v1').catch(() => {}); } catch (e) { /* ingenting å tømme */ }

createRoot(document.getElementById('dc-root')).render(<LoginPage />);
