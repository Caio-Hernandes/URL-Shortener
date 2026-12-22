export const MAX_URL_LENGTH = 2048;

/**
 * Interpreta e padroniza a URL; retorna null se não for um link http(s) aceitável.
 * O resultado é salvo, comparado (deduplicação) e usado no redirecionamento.
 */
export function parseHttpUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;

  // new URL() já deixa esquema e host em minúsculas e remove a porta padrão.
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  if (url.search === '') url.search = ''; // remove um "?" vazio
  if (url.hash === '') url.hash = ''; // remove um "#" vazio

  return url.href.length <= MAX_URL_LENGTH ? url : null;
}
