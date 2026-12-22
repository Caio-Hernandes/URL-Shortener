import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';

export type AppProcess = Awaited<ReturnType<typeof startProcess>>;

/** Inicia um arquivo compilado (dist/) em outro processo e espera ele escrever "readyText". */
export async function startProcess(file: string, env: Record<string, string>, readyText: string) {
  const child = spawn(process.execPath, [file], { env: { ...process.env, ...env } });
  const exited = once(child, 'exit') as Promise<[code: number | null, signal: string | null]>;

  let output = '';
  await new Promise<void>((resolve, reject) => {
    const fail = (reason: string) => {
      child.kill('SIGKILL');
      reject(new Error(`${file} ${reason}. Saída:\n${output}`));
    };
    const timer = setTimeout(fail, 20_000, 'demorou demais para iniciar');
    const read = (chunk: Buffer) => {
      output += chunk;
      if (output.includes(readyText)) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    void exited.then(() => {
      clearTimeout(timer);
      fail('encerrou antes de ficar pronto');
    });
  });

  return {
    /** Envia o sinal e devolve o código de saída (nulo se o processo foi morto pelo sinal). */
    async stop(signal: NodeJS.Signals = 'SIGTERM') {
      child.kill(signal);
      const [code] = await exited;
      return code;
    },
  };
}

export async function freePort(): Promise<number> {
  const server = createServer().listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}
