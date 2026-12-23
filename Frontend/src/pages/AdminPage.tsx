import { useEffect, useState } from 'react';
import { api } from '../utils/api';
import { Dashboard } from '../components/Dashboard';
import { ShortenPage } from './ShortenPage';
import '../admin.css';

/** /admin: o dashboard, ou o popup de senha sobre a página de encurtar se não houver sessão. */
export function AdminPage() {
  const [session, setSession] = useState<'checking' | 'none' | 'active'>('checking');

  // O JavaScript não enxerga o cookie de sessão, então pergunta ao servidor.
  useEffect(() => {
    api('GET', '/api/admin/session').then(
      () => setSession('active'),
      () => setSession('none'),
    );
  }, []);

  if (session === 'checking') return null;
  if (session === 'none') return <ShortenPage loginOpen />;
  return <Dashboard onSessionEnd={() => setSession('none')} />;
}
