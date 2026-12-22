const INTERVAL_MS = 10_000;

/** Para falhas que se repetem a cada requisição: no máximo um log a cada 10 s. */
export function createThrottledLog(message: string) {
  let lastAt = -Infinity;
  return (err?: unknown) => {
    if (performance.now() - lastAt < INTERVAL_MS) return;
    lastAt = performance.now();
    console.error(message, err instanceof Error ? err.message || err : (err ?? ''));
  };
}
