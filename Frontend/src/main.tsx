import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/archivo/wdth.css';
import './style.css';
import { AdminPage } from './pages/AdminPage';
import { ShortenPage } from './pages/ShortenPage';
import { ThemeProvider } from './contexts/ThemeContext';

// São só duas páginas, então um if basta no lugar de uma biblioteca de rotas.
const isAdmin = /^\/admin\/?$/.test(location.pathname);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>{isAdmin ? <AdminPage /> : <ShortenPage />}</ThemeProvider>
  </StrictMode>,
);
