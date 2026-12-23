function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
  return value;
}

function requiredKey(name: string): string {
  const value = required(name);
  if (value.length < 32) throw new Error(`${name} deve ter pelo menos 32 caracteres.`);
  return value;
}

export function loadServerConfig() {
  return {
    port: Number(process.env.PORT) || 3000,
    // Origem pública do encurtador. Não usamos o header Host, que o cliente pode forjar.
    baseUrl: new URL(required('BASE_URL')).origin,
    databaseUrl: required('DATABASE_URL'),
    redisUrl: required('REDIS_URL'),
    rabbitUrl: required('RABBITMQ_URL'),
    adminApiKey: requiredKey('ADMIN_API_KEY'),
    // Quantos proxies existem na frente do servidor. Um valor maior que o real permitiria forjar o IP.
    trustedProxies: Number(process.env.TRUSTED_PROXIES) || 0,
    createLimit: Number(process.env.CREATE_LIMIT_PER_MINUTE) || 20,
  };
}

export function loadWorkerConfig() {
  return { databaseUrl: required('DATABASE_URL'), rabbitUrl: required('RABBITMQ_URL') };
}
