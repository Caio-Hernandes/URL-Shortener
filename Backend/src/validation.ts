import type { Request } from 'express';

export function isValidUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

// Um link que aponta para o próprio encurtador pode criar um loop de redirecionamentos.
export function pointsToSelf(url: string, req: Request): boolean {
  // Passar o Host por new URL() normaliza maiúsculas e a porta padrão.
  const { protocol, host } = new URL(url);
  const ownHost = req.get('host');
  if (!ownHost || !URL.canParse(`${protocol}//${ownHost}`)) return false;
  return host === new URL(`${protocol}//${ownHost}`).host;
}
