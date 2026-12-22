import express from 'express';
import type { Request, Response } from 'express';
import { decodeBase62, encodeBase62 } from './base62.js';
import { errorHandler } from './error-handler.js';
import { isValidUrl, pointsToSelf } from './validation.js';

// Armazenamento em memória (V1): some quando o servidor reinicia.
const urls = new Map<number, string>();
let nextId = 1;

export const app = express();
app.use(express.json());

app.post('/api/urls', (req: Request, res: Response) => {
  const { url } = req.body ?? {};

  if (!isValidUrl(url)) {
    res.status(400).json({ error: 'Informe uma URL http(s) válida no campo "url".' });
    return;
  }

  if (pointsToSelf(url, req)) {
    res.status(400).json({ error: 'Não é possível encurtar um link deste próprio site.' });
    return;
  }

  const id = nextId++;
  urls.set(id, url);

  const code = encodeBase62(id);
  const shortUrl = `${req.protocol}://${req.get('host')}/${code}`;

  res.status(201).json({ code, shortUrl });
});

app.get('/:code', (req: Request<{ code: string }>, res: Response) => {
  const { code } = req.params;
  const id = decodeBase62(code);
  // Só vale o código canônico: sem isto, "01" e "001" abririam o mesmo link que "1".
  const url = id !== null && encodeBase62(id) === code ? urls.get(id) : undefined;

  if (!url) {
    res.status(404).json({ error: 'Link não encontrado.' });
    return;
  }

  res.redirect(302, url);
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok' });
});

app.use(errorHandler); // precisa vir depois das rotas
