import type { PrismaClient, Url } from '../../generated/prisma/client.js';

type NewUrl = Pick<Url, 'code' | 'originalUrl'>;
type CodeOrNumber = { code: string; number: null } | { code: null; number: bigint };

export function createUrlRepository(prisma: PrismaClient) {
  return {
    findByCode(code: string): Promise<Url | null> {
      return prisma.url.findUnique({ where: { code } });
    },

    /**
     * Em uma única consulta: o código da URL, se ela já existir, ou um número novo para gerá-lo.
     * O nextval só é executado quando a URL não existe, então repetidas não gastam números.
     */
    async findCodeOrNextNumber(originalUrl: string): Promise<CodeOrNumber> {
      const rows = await prisma.$queryRaw<[CodeOrNumber]>`
        SELECT u.code,
               CASE WHEN u.code IS NULL THEN nextval('url_number_seq') END AS number
        FROM (SELECT 1) AS x
        LEFT JOIN urls u ON u.original_url = ${originalUrl}`;
      return rows[0];
    },

    /** Salva o link ou, se a URL já existir, devolve o registro que já estava lá. */
    async createOrFind(data: NewUrl): Promise<{ url: Url; created: boolean }> {
      // INSERT ... ON CONFLICT DO NOTHING: o banco decide de forma atômica quem cria.
      const [inserted] = await prisma.url.createManyAndReturn({ data: [data], skipDuplicates: true });
      if (inserted) return { url: inserted, created: true };

      // Se o conflito não foi na URL, e sim no código, isto lança erro em vez de devolver outro link.
      const url = await prisma.url.findUniqueOrThrow({ where: { originalUrl: data.originalUrl } });
      return { url, created: false };
    },
  };
}

export type UrlRepository = ReturnType<typeof createUrlRepository>;
