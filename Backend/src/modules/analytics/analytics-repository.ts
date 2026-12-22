import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { TIME_ZONE } from './time-zone.js';

export type Interval = 'day' | 'week' | 'month';

// Os totais vêm de access_daily, já somados por dia; a tabela de eventos não é lida aqui.
// São relatórios, então este repository também lê a tabela urls, do outro módulo.
export function createAnalyticsRepository(prisma: PrismaClient) {
  // "days" inclui hoje: 7 dias = hoje e os 6 anteriores.
  const today = Prisma.sql`(now() AT TIME ZONE ${TIME_ZONE})::date`;
  const firstDay = (days: number) => Prisma.sql`(${today} - ${days - 1}::int)`;
  const firstInstant = (days: number) =>
    Prisma.sql`(${firstDay(days)}::timestamp AT TIME ZONE ${TIME_ZONE})`;

  return {
    async overview(days: number) {
      // Lê o dobro do período e separa em atual e anterior, de mesma duração.
      const rows = await prisma.$queryRaw<
        [
          {
            links: number;
            opened: number;
            previousLinks: number;
            accesses: number;
            previousAccesses: number;
          },
        ]
      >`
        SELECT u.*, a.*
        FROM (
          SELECT count(*) FILTER (WHERE is_current)::float8 AS links,
                 count(*) FILTER (WHERE NOT is_current)::float8 AS "previousLinks",
                 count(*) FILTER (
                   WHERE is_current AND EXISTS (SELECT 1 FROM access_daily d WHERE d.code = l.code)
                 )::float8 AS opened
          FROM (
            SELECT code, created_at >= ${firstInstant(days)} AS is_current
            FROM urls WHERE created_at >= ${firstInstant(days * 2)}
          ) l
        ) u, (
          SELECT coalesce(sum(count) FILTER (WHERE date >= ${firstDay(days)}), 0)::float8 AS accesses,
                 coalesce(sum(count) FILTER (WHERE date < ${firstDay(days)}), 0)::float8
                   AS "previousAccesses"
          FROM access_daily WHERE date >= ${firstDay(days * 2)}
        ) a`;
      return rows[0];
    },

    topUrls(days: number, limit: number) {
      return prisma.$queryRaw<{ code: string; originalUrl: string; accesses: number }[]>`
        SELECT u.code, u.original_url AS "originalUrl", top.accesses
        FROM (
          SELECT code, sum(count)::float8 AS accesses
          FROM access_daily
          WHERE date >= ${firstDay(days)}
          GROUP BY code
          ORDER BY accesses DESC, code
          LIMIT ${limit}
        ) top
        JOIN urls u ON u.code = top.code
        ORDER BY top.accesses DESC, u.code`;
    },

    topDomains(days: number, limit: number) {
      return prisma.$queryRaw<{ domain: string; links: number }[]>`
        SELECT substring(original_url FROM '^https?://(?:[^/?#]*@)?([^/:?#]+)') AS domain,
               count(*)::float8 AS links
        FROM urls
        WHERE created_at >= ${firstInstant(days)}
        GROUP BY domain
        ORDER BY links DESC, domain
        LIMIT ${limit}`;
    },

    devices(days: number) {
      return prisma.$queryRaw<{ device: string; accesses: number }[]>`
        SELECT device, sum(count)::float8 AS accesses
        FROM access_sources_daily
        WHERE date >= ${firstDay(days)}
        GROUP BY device
        ORDER BY accesses DESC, device`;
    },

    referrers(days: number, limit: number) {
      return prisma.$queryRaw<{ domain: string | null; accesses: number }[]>`
        SELECT nullif(referer_host, '') AS domain, sum(count)::float8 AS accesses
        FROM access_sources_daily
        WHERE date >= ${firstDay(days)}
        GROUP BY referer_host
        ORDER BY accesses DESC, referer_host
        LIMIT ${limit}`;
    },

    timeseries(days: number, interval: Interval) {
      // generate_series garante uma linha também para os períodos sem movimento.
      return prisma.$queryRaw<{ date: string; links: number; accesses: number }[]>`
        WITH accesses AS (
          SELECT date_trunc(${interval}, date::timestamp) AS bucket, sum(count) AS total
          FROM access_daily WHERE date >= ${firstDay(days)} GROUP BY bucket
        ), links AS (
          SELECT date_trunc(${interval}, created_at AT TIME ZONE ${TIME_ZONE}) AS bucket,
                 count(*) AS total
          FROM urls WHERE created_at >= ${firstInstant(days)} GROUP BY bucket
        )
        SELECT to_char(bucket, 'YYYY-MM-DD') AS date,
               coalesce(links.total, 0)::float8 AS links,
               coalesce(accesses.total, 0)::float8 AS accesses
        FROM generate_series(
          date_trunc(${interval}, ${firstDay(days)}::timestamp),
          ${today}::timestamp,
          ('1 ' || ${interval})::interval
        ) AS bucket
        LEFT JOIN links USING (bucket)
        LEFT JOIN accesses USING (bucket)
        ORDER BY bucket`;
    },

    /** Paginação: links do mais novo para o mais antigo, a partir do link "after" (sem incluí-lo). */
    listUrls(limit: number, after: string | null) {
      const page = after
        ? Prisma.sql`WHERE (created_at, code) < (SELECT created_at, code FROM urls WHERE code = ${after})`
        : Prisma.empty;
      // A soma roda só para os links desta página, pela chave primária de access_daily.
      return prisma.$queryRaw<
        { code: string; originalUrl: string; createdAt: Date; accesses: number }[]
      >`
        SELECT u.code, u.original_url AS "originalUrl", u.created_at AS "createdAt",
               (SELECT coalesce(sum(count), 0)::float8 FROM access_daily a
                WHERE a.code = u.code) AS accesses
        FROM (
          SELECT * FROM urls ${page} ORDER BY created_at DESC, code DESC LIMIT ${limit}
        ) u
        ORDER BY u.created_at DESC, u.code DESC`;
    },

    async urlStats(code: string, days: number) {
      const url = await prisma.url.findUnique({ where: { code } });
      if (!url) return null;

      const daily = await prisma.$queryRaw<{ date: string; accesses: number }[]>`
        SELECT to_char(day, 'YYYY-MM-DD') AS date, coalesce(a.count, 0)::float8 AS accesses
        FROM generate_series(${firstDay(days)}::timestamp, ${today}::timestamp, '1 day') AS day
        LEFT JOIN access_daily a ON a.code = ${code} AND a.date = day::date
        ORDER BY day`;
      const { _sum } = await prisma.accessDaily.aggregate({ where: { code }, _sum: { count: true } });
      return { url, totalAccesses: _sum.count ?? 0, daily };
    },
  };
}

export type AnalyticsRepository = ReturnType<typeof createAnalyticsRepository>;
