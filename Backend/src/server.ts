import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPrisma } from './lib/database.js';

const { port, baseUrl, databaseUrl } = loadConfig();
const app = createApp({ prisma: createPrisma(databaseUrl), baseUrl });

app.listen(port, (err) => {
  if (err) throw err; // ex.: porta em uso
  console.log(`Servidor rodando em ${baseUrl} (porta ${port})`);
});
