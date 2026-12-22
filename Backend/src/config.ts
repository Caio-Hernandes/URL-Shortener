function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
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
    createLimit: Number(process.env.CREATE_LIMIT_PER_MINUTE) || 20,
  };
}

export function loadWorkerConfig() {
  return { databaseUrl: required('DATABASE_URL'), rabbitUrl: required('RABBITMQ_URL') };
}
