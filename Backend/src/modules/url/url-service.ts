import { AppError } from '../../lib/app-error.js';
import { encodeNumber, isCode } from './shortcode.js';
import { parseHttpUrl } from './url.js';
import type { UrlCache } from './url-cache.js';
import type { UrlRepository } from './url-repository.js';

const linkNotFound = () => new AppError(404, 'Link não encontrado.');

export function createUrlService(repository: UrlRepository, cache: UrlCache, baseUrl: string) {
  const ownHost = new URL(baseUrl).host;
  const toLink = (code: string) => ({ code, shortUrl: `${baseUrl}/${code}` });

  return {
    async shorten(input: unknown) {
      const parsed = parseHttpUrl(input);
      if (!parsed) {
        throw new AppError(400, 'Informe uma URL http(s) válida no campo "url".');
      }
      // Um link para o próprio encurtador pode criar um loop de redirecionamentos.
      if (parsed.host === ownHost) {
        throw new AppError(400, 'Não é possível encurtar um link deste próprio site.');
      }

      const originalUrl = parsed.href;
      const found = await repository.findCodeOrNextNumber(originalUrl);
      if (found.code !== null) return { ...toLink(found.code), created: false };

      // Outra requisição pode criar a mesma URL depois da busca acima; createOrFind trata esse caso.
      const code = encodeNumber(found.number);
      const { url, created } = await repository.createOrFind({ code, originalUrl });
      return { ...toLink(url.code), created };
    },

    async resolve(code: string): Promise<string> {
      if (!isCode(code)) throw linkNotFound();

      // Cache-aside: tenta o Redis; se não estiver lá, busca no banco e guarda para os próximos.
      const cached = await cache.get(code);
      if (cached !== null) return cached;

      const url = await repository.findByCode(code);
      if (!url) throw linkNotFound();

      void cache.set(code, url.originalUrl); // sem await: o redirecionamento não espera o Redis
      return url.originalUrl;
    },
  };
}

export type UrlService = ReturnType<typeof createUrlService>;
