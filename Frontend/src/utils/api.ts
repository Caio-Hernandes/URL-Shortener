export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Chama a API e devolve o JSON da resposta. Lança ApiError com a mensagem enviada pelo servidor. */
export async function api<T = void>(method: string, path: string, body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      ...(body && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new ApiError(0, 'Sem conexão com o servidor.');
  }

  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null); // um proxy pode responder sem JSON
  if (!res.ok || data === null) {
    throw new ApiError(res.status, data?.error ?? 'Erro no servidor. Tente novamente.');
  }
  return data as T;
}

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : 'Erro inesperado.';
