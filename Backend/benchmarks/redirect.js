// Abertura de links: 80% dos acessos em 1000 links populares, 20% espalhados por 100 mil.
// Requer links com códigos b1..b100000 (ver README).
import { check } from 'k6';
import http from 'k6/http';

export const options = {
  vus: Number(__ENV.VUS || 50),
  duration: __ENV.DURATION || '10s',
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
  thresholds: { checks: ['rate==1'] },
};

export default function () {
  const range = Math.random() < 0.8 ? 1000 : 100000;
  const code = `b${1 + Math.floor(Math.random() * range)}`;
  const res = http.get(`${__ENV.BASE_URL}/${code}`, {
    redirects: 0,
    tags: { name: 'redirect' },
  });
  check(res, { 'status 302': (r) => r.status === 302 });
}
