import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/archivo/wdth.css';
import './style.css';
import { AdminPage } from './pages/AdminPage';
import { ShortenPage } from './pages/ShortenPage';
import { ThemeProvider } from './contexts/ThemeContext';

// São só duas páginas, então um if basta no lugar de uma biblioteca de rotas.
const isAdmin = /^\/admin\/?$/.test(location.pathname);
// Em qualquer outro caminho, o servidor só entrega a página quando o link curto não existe.
const linkNotFound = !isAdmin && location.pathname !== '/';

// Espera a fonte: sem ela, o título apareceria em outra letra e a página saltaria na troca.
// Em conexão lenta, desiste depois de 1 segundo.
await Promise.race([
  document.fonts.load('1em "Archivo Variable"').catch(() => {}),
  new Promise((resolve) => setTimeout(resolve, 1000)),
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>{isAdmin ? <AdminPage /> : <ShortenPage linkNotFound={linkNotFound} />}</ThemeProvider>
  </StrictMode>,
);
