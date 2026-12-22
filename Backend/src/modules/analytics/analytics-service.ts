import { AppError } from '../../lib/app-error.js';
import { isCode } from '../url/shortcode.js';
import type { AnalyticsRepository, Interval } from './analytics-repository.js';

// Um ano estourou o limite de 2 s por consulta com 3 milhões de linhas em access_daily.
const PERIODS = { '7d': 7, '30d': 30, '90d': 90 } as const;
const INTERVALS: readonly Interval[] = ['day', 'week', 'month'];
const MAX_LIMIT = 100;

type Period = keyof typeof PERIODS;
/** Parâmetros como chegam da URL: qualquer um pode faltar ou ser inválido. */
type Query = { period?: unknown; interval?: unknown; limit?: unknown; cursor?: unknown };

function parsePeriod(value: unknown = '30d'): { period: Period; days: number } {
  if (typeof value !== 'string' || !Object.hasOwn(PERIODS, value)) {
    throw new AppError(400, `"period" deve ser um destes: ${Object.keys(PERIODS).join(', ')}.`);
  }
  return { period: value as Period, days: PERIODS[value as Period] };
}

function parseInterval(value: unknown = 'day'): Interval {
  const interval = INTERVALS.find((option) => option === value);
  if (!interval) throw new AppError(400, `"interval" deve ser um destes: ${INTERVALS.join(', ')}.`);
  return interval;
}

function parseCursor(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !isCode(value)) throw new AppError(400, '"cursor" inválido.');
  return value;
}

function parseLimit(value: unknown = '10'): number {
  const limit = typeof value === 'string' && /^\d{1,3}$/.test(value) ? Number(value) : 0;
  if (limit < 1 || limit > MAX_LIMIT) {
    throw new AppError(400, `"limit" deve ser um número de 1 a ${MAX_LIMIT}.`);
  }
  return limit;
}

export function createAnalyticsService(repository: AnalyticsRepository, baseUrl: string) {
  const shortUrl = (code: string) => `${baseUrl}/${code}`;

  return {
    async overview(query: Query) {
      const { period, days } = parsePeriod(query.period);
      const { links, opened, accesses, previousLinks, previousAccesses } =
        await repository.overview(days);
      return {
        period,
        links,
        accesses,
        // Dos links criados no período, a fração (0 a 1) que já foi aberta ao menos uma vez.
        conversionRate: links === 0 ? null : opened / links,
        // Os mesmos números no período anterior, de mesma duração.
        previous: { links: previousLinks, accesses: previousAccesses },
      };
    },

    async topUrls(query: Query) {
      const { period, days } = parsePeriod(query.period);
      const items = await repository.topUrls(days, parseLimit(query.limit));
      return { period, items: items.map((item) => ({ ...item, shortUrl: shortUrl(item.code) })) };
    },

    async topDomains(query: Query) {
      const { period, days } = parsePeriod(query.period);
      return { period, items: await repository.topDomains(days, parseLimit(query.limit)) };
    },

    async devices(query: Query) {
      const { period, days } = parsePeriod(query.period);
      return { period, items: await repository.devices(days) };
    },

    /** Sites de onde vieram os acessos; "domain" nulo é acesso direto ou origem não informada. */
    async referrers(query: Query) {
      const { period, days } = parsePeriod(query.period);
      return { period, items: await repository.referrers(days, parseLimit(query.limit)) };
    },

    async timeseries(query: Query) {
      const { period, days } = parsePeriod(query.period);
      const interval = parseInterval(query.interval);
      return { period, interval, items: await repository.timeseries(days, interval) };
    },

    /** Paginação por cursor: cada página começa depois do último link da anterior. */
    async listUrls(query: Query) {
      const limit = parseLimit(query.limit);
      // Busca um a mais só para saber se existe próxima página.
      const rows = await repository.listUrls(limit + 1, parseCursor(query.cursor));
      const items = rows.slice(0, limit);
      return {
        items: items.map((item) => ({ ...item, shortUrl: shortUrl(item.code) })),
        nextCursor: rows.length > limit ? items.at(-1)!.code : null,
      };
    },

    async urlStats(code: string, query: Query) {
      const { period, days } = parsePeriod(query.period);
      const stats = await repository.urlStats(code, days);
      if (!stats) throw new AppError(404, 'Link não encontrado.');

      const { url, totalAccesses, daily } = stats;
      return { ...url, shortUrl: shortUrl(code), totalAccesses, period, daily };
    },
  };
}

export type AnalyticsService = ReturnType<typeof createAnalyticsService>;
