import { useEffect, useState } from 'react';
import { ApiError, api, messageOf } from '../utils/api';
import { DailyCharts } from './DailyCharts';
import type { Day } from './DailyCharts';
import { count, formatNumber, formatPercent } from '../utils/format';
import { LinkList } from './LinkList';
import { Logo } from './Logo';
import { Ranking } from './Ranking';
import { ThemeToggle } from './ThemeToggle';

const PERIODS = { '7d': 7, '30d': 30, '90d': 90 };
type Period = keyof typeof PERIODS;

type Overview = {
  links: number;
  accesses: number;
  conversionRate: number | null;
  previous: { accesses: number };
};
type Items<T> = { items: T[] };

/** Uma requisição por informação, todas ao mesmo tempo. */
async function loadReport(period: Period) {
  const get = <T,>(name: string, params = '') =>
    api<T>('GET', `/api/analytics/${name}?period=${period}${params}`);

  const [overview, days, urls, domains, devices, referrers] = await Promise.all([
    get<Overview>('overview'),
    get<Items<Day>>('timeseries', '&interval=day'),
    get<Items<{ code: string; originalUrl: string; shortUrl: string; accesses: number }>>(
      'top-urls',
      '&limit=5',
    ),
    get<Items<{ domain: string; links: number }>>('top-domains', '&limit=5'),
    get<Items<{ device: string; accesses: number }>>('devices'),
    get<Items<{ domain: string | null; accesses: number }>>('referrers', '&limit=5'),
  ]);
  return {
    period,
    overview,
    days: days.items,
    urls: urls.items,
    domains: domains.items,
    devices: devices.items,
    referrers: referrers.items,
  };
}

type Report = Awaited<ReturnType<typeof loadReport>>;

const DEVICES: Record<string, string> = {
  desktop: 'Computador',
  mobile: 'Celular ou tablet',
  unknown: 'Não identificado',
};

export function Dashboard({ onSessionEnd }: { onSessionEnd: () => void }) {
  const [period, setPeriod] = useState<Period>('30d');
  const [refresh, setRefresh] = useState(0);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // 401 em qualquer chamada significa que a sessão venceu: volta para a senha.
  function handleError(err: unknown) {
    if (err instanceof ApiError && err.status === 401) onSessionEnd();
    else setError(messageOf(err));
  }

  useEffect(() => {
    // Ao trocar de período rapidamente, só a última resposta interessa.
    let current = true;
    setLoading(true);
    setError('');
    loadReport(period)
      .then((loaded) => current && setReport(loaded))
      .catch((err) => current && handleError(err))
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [period, refresh]);

  async function logout() {
    try {
      await api('DELETE', '/api/admin/session');
      location.assign('/');
    } catch (err) {
      handleError(err);
    }
  }

  return (
    <main className="admin">
      <header>
        <Logo />
        <h1>Admin</h1>
        <div className="periods" role="group" aria-label="Período">
          {(Object.keys(PERIODS) as Period[]).map((option) => (
            <button key={option} aria-pressed={option === period} onClick={() => setPeriod(option)}>
              {PERIODS[option]} dias
            </button>
          ))}
        </div>
        <div className="actions">
          <button onClick={() => setRefresh(refresh + 1)} disabled={loading}>
            Atualizar
          </button>
          <button onClick={logout}>Sair</button>
          <ThemeToggle />
        </div>
      </header>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!report && loading && <p role="status">Carregando...</p>}
      {report && (
        <div className="report" aria-busy={loading}>
          <Summary report={report} />
          <DailyCharts days={report.days} />
          <div className="rankings">
            <Ranking
              title="Links mais acessados"
              items={report.urls.map((url) => ({
                key: url.code,
                label: <a href={url.shortUrl}>/{url.code}</a>,
                detail: url.originalUrl,
                value: url.accesses,
              }))}
              empty="Nenhum acesso no período."
            />
            <Ranking
              title="Domínios mais encurtados"
              items={report.domains.map(({ domain, links }) => ({
                key: domain,
                label: domain,
                value: links,
              }))}
              empty="Nenhum link criado no período."
            />
            <Ranking
              title="Origem dos acessos"
              items={report.referrers.map(({ domain, accesses }) => ({
                key: domain ?? '',
                label: domain ?? 'Direto ou não informada',
                value: accesses,
              }))}
              empty="Nenhum acesso no período."
            />
            <Ranking
              title="Aparelhos"
              items={report.devices.map(({ device, accesses }) => ({
                key: device,
                label: DEVICES[device] ?? device,
                value: accesses,
              }))}
              empty="Nenhum acesso no período."
            />
          </div>
        </div>
      )}
      <LinkList refresh={refresh} onError={handleError} />

      <footer>
        <a href="/">Encurtar um link</a>
      </footer>
    </main>
  );
}

function Summary({ report }: { report: Report }) {
  const { accesses, links, conversionRate, previous } = report.overview;
  const days = PERIODS[report.period];

  return (
    <section className="summary" aria-label="Resumo">
      <p>
        <strong>{formatNumber(accesses)}</strong>
        {accesses === 1 ? 'acesso' : 'acessos'} nos últimos {days} dias
        <small>{compare(accesses, previous.accesses, days)}</small>
      </p>
      <p>
        <strong>{formatNumber(links)}</strong>
        {links === 1 ? 'link criado' : 'links criados'}
        {conversionRate !== null && (
          <small>{formatPercent(conversionRate)} já foram abertos ao menos uma vez</small>
        )}
      </p>
    </section>
  );
}

function compare(current: number, previous: number, days: number) {
  if (previous === 0) return `Nenhum acesso nos ${days} dias anteriores`;
  const change = current / previous - 1;
  const before = `${days} dias anteriores (${count(previous, 'acesso', 'acessos')})`;
  if (Math.abs(change) < 0.005) return `Igual aos ${before}`;
  return `${formatPercent(Math.abs(change))} a ${change > 0 ? 'mais' : 'menos'} que nos ${before}`;
}
