# URL Shortener

Encurtador de URLs pequeno em funcionalidades, que evolui por versões para enfrentar problemas reais: persistência, concorrência, cache, mensageria e deploy.

## Rodando localmente

Requisitos: Node.js 24 e Docker.

```sh
docker compose up -d --wait   # PostgreSQL (5433), Redis (6380) e RabbitMQ (5673)
cd Backend
npm install
cp .env.example .env
npm run migrate:deploy
npm run dev          # servidor
npm run dev:worker   # worker de analytics, em outro terminal
```

Testes (sobem PostgreSQL, Redis e RabbitMQ descartáveis, o Docker precisa estar aberto): `npm test`.

| Método | Rota | Resposta |
|---|---|---|
| POST | `/api/urls` com `{ "url": "..." }` | 201 se criou, 200 se a URL já existia, 429 acima do limite por IP |
| GET | `/:code` | 302 para a URL original |
| GET | `/api/health` | 200 se o processo está no ar |

Se o banco estiver indisponível, as rotas de link respondem 503 com `Retry-After`.

## Arquitetura

Monólito modular: cada domínio fica em uma pasta de `Backend/src/modules/`, com suas rotas, controller, service e repository.

```
rotas → controller (HTTP) → service (regras) → repository (banco)
```

O código segue princípios do SOLID, principalmente dois:

- **Responsabilidade única (S):** o controller só trata HTTP, o service só as regras e o repository só o banco.
- **Inversão de dependência (D):** cada peça recebe pronta a dependência de que precisa, em vez de criá-la. Os tipos vêm da própria implementação; interfaces separadas só entram quando houver uma segunda implementação.

As peças são criadas por **factory functions** com injeção de dependência, e o `app.ts` faz a montagem:

```ts
const service = createUrlService(createUrlRepository(prisma), baseUrl);
const controller = createUrlController(service);
```

Por que não classes: o Express recebe os handlers soltos (`router.post('/api/urls', controller.create)`), e um método comum de classe perderia o `this`. Com closures esse problema não existe. O ganho prático está nos testes, que passam um banco descartável para `createApp` sem mudar o código.

## V1: encurtador básico

Express, `Map` em memória e base62 próprio. Problemas que ela deixou:

- Reiniciar apagava os links e zerava o contador, então um código antigo podia passar a abrir outra URL.
- Os códigos eram sequenciais (`1`, `2`, `3`).
- A mesma URL gerava um código novo a cada envio.

## V2: persistência

| Problema | Solução | Trade-off |
|---|---|---|
| Links perdidos no reinício | PostgreSQL, com o código como chave primária | Cada acesso passa a custar uma consulta (cache na V4) |
| SQL e tipos mantidos à mão | Prisma: schema único, client tipado e migrations | Mais uma dependência e geração de código; `CHECK` ainda exige SQL na migration |
| Códigos previsíveis | Sqids com alfabeto embaralhado | É ofuscação, não segurança; o alfabeto não deve mudar |
| URLs repetidas | `UNIQUE` na URL padronizada | O índice guarda a URL inteira, por isso o limite de 2048 caracteres |

### Geração do código

```
sequence do PostgreSQL → número único → Sqids → código salvo
```

O número é descartado: só o código vai para a tabela. Como cada número é único, não há colisão. A versão do Sqids está fixada, e um teste confere a geração: com outro alfabeto, um código novo poderia repetir um já salvo.

### Corrida na criação

A primeira implementação consultava se a URL existia e depois inseria. Requisições simultâneas com a mesma URL nova passavam juntas pela consulta: o `UNIQUE` impedia a duplicata, mas quem perdia a corrida recebia erro 500.

A solução foi trocar o insert por `INSERT ... ON CONFLICT DO NOTHING`. A busca inicial continua, para que uma URL repetida custe uma consulta só; se duas requisições passarem juntas por ela, o banco decide de forma atômica quem cria, e as demais recebem o link existente.

Medição local, 10 rodadas de 20 requisições simultâneas com a mesma URL:

| | 201 | 200 | 500 |
|---|---|---|---|
| Buscar e inserir | 10 | 0 | 190 |
| Buscar e inserir com `ON CONFLICT` | 10 | 190 | 0 |

### Consultas por operação

A busca e o `nextval` da sequence são feitos em uma única consulta, que devolve o código existente ou um número novo.

| Operação | Inserir direto | Buscar, depois pegar o número | Consulta única (atual) |
|---|---|---|---|
| URL nova | 2 | 3 | 2 |
| URL repetida | 3 | 1 | 1 |
| Abrir um link | 1 | 1 | 1 |

O custo é um SQL escrito à mão no repository, porque o Prisma não expressa essa consulta.

## V3: concorrência

A corrida na criação foi resolvida na V2. Para achar o que faltava, o sistema foi estressado com duas instâncias no mesmo banco, rajadas de até 2000 envios simultâneos e falhas do PostgreSQL. Nenhum código ou URL se repetiu. Os problemas apareceram nas falhas:

| Problema | Solução | Trade-off |
|---|---|---|
| Com o banco congelado, as requisições ficavam mais de 20 s sem resposta | Limites de tempo: 3 s para obter conexão, 2 s por consulta no PostgreSQL e 3 s no driver | Em sobrecarga extrema, parte dos envios é recusada em vez de esperar |
| Falha do banco saía como erro 500 | 503 com `Retry-After` | A lista de erros reconhecidos depende das versões do Prisma e do `pg` |
| Reiniciar o servidor derrubava requisições em andamento | Em `SIGTERM`, para de aceitar conexões, termina as atuais e fecha o banco (até 10 s) | O encerramento pode demorar alguns segundos |

**Repetir é sempre seguro.** Um insert pode ter sido salvo mesmo que o cliente tenha recebido 503. Como a criação é idempotente, a nova tentativa devolve o mesmo link em vez de duplicar.

Os testes cobrem duas instâncias com pools separados, tabela travada e banco fora do ar.

## V4: performance

O volume de um encurtador está em abrir links, e cada abertura custava uma consulta ao PostgreSQL.

| Problema | Solução | Trade-off |
|---|---|---|
| Toda abertura consultava o banco | Cache-aside no Redis, com TTL de 1 hora | Mais um serviço para manter; a primeira abertura faz uma ida a mais |
| Uma pessoa podia criar links sem limite | Rate limit por IP no Redis: 20 por minuto, somando todas as instâncias | Quem divide o mesmo IP divide o limite |
| O Redis poderia virar um ponto único de falha | Se ele falhar ou passar de 200 ms, a aplicação segue pelo PostgreSQL e conta o limite na memória | Com o Redis fora, o limite vale por instância, não no total |

**Invalidação:** não é necessária, porque um código sempre aponta para a mesma URL. O TTL só libera memória.

**Rate limit:** a primeira versão contava em janelas fixas de 1 minuto, e quem enviasse 20 no fim de uma janela e 20 no começo da outra passava com 40 em segundos. A atual é deslizante: guarda o horário dos envios aceitos e conta os dos últimos 60 segundos, em um script Lua atômico. Cada instância também mantém a própria contagem, que assume se o Redis cair.

### Benchmark: abertura de links

| | V3 (PostgreSQL) | V4 (Redis) |
|---|---|---|
| Requisições por segundo | 2.912 e 3.025 | 8.791 e 9.145 |
| Latência mediana | 15,7 e 15,3 ms | 5,0 e 4,8 ms |
| Latência p95 | 23,8 e 22,2 ms | 9,0 e 8,6 ms |

Os dois valores são de duas rodadas alternadas (V3, V4, V4, V3). No total, 83% das buscas no cache acertaram.

Condições: 10 s por rodada após aquecimento de 3 s, 50 usuários virtuais do k6, uma instância da aplicação, 100 mil links, 80% dos acessos em 1000 links populares. Tudo em contêineres na mesma máquina, então os números servem para comparar as versões, não para prever a produção.

Com o Redis congelado, as aberturas continuaram respondendo 302, em cerca de 250 ms.

Para repetir em um banco **de teste**, crie os links e rode o k6 com o servidor no ar:

```sql
INSERT INTO urls SELECT 'b' || g, 'https://example.com/pagina/' || g FROM generate_series(1, 100000) g;
```

```sh
k6 run -e BASE_URL=http://localhost:3000 Backend/tests/benchmarks/redirect.js
```

## V5: mensageria e analytics (parte 1)

Cada abertura de link precisa ser contada, mas gravar no banco durante o redirecionamento desfaria o ganho do cache.

```
GET /:code → responde 302 → evento → RabbitMQ → worker → PostgreSQL
```

O servidor responde primeiro e registra o acesso depois. Um worker, em processo separado, grava em lotes. Se o analytics parar, os links continuam abrindo.

| Problema | Solução | Trade-off |
|---|---|---|
| O RabbitMQ pode entregar a mesma mensagem duas vezes | Cada evento tem um ID único, e só eventos realmente inseridos entram na soma do dia | A tabela de eventos cresce sem limite; falta definir por quanto tempo guardar |
| Gravar evento por evento | Lotes de cerca de 500 eventos em um único comando SQL | O total aparece com até alguns instantes de atraso |
| Queda do worker | A mensagem só é confirmada depois de gravada | Pode haver reentrega, que o ID resolve |
| Queda do banco | O worker espera e tenta de novo; os eventos ficam na fila | A fila cresce enquanto isso |
| Queda do RabbitMQ | O servidor guarda até 50 mil eventos na memória e reenvia | Acima disso, ou se o servidor cair junto, eventos se perdem |
| Mensagem malformada | Vai para a fila `access-events.failed` | Precisa ser analisada manualmente |

**Privacidade:** o IP não é registrado. Do endereço de origem, só o domínio é guardado; do user-agent, só o tipo (desktop, mobile, bot ou desconhecido).

### Os eventos em grupos

A primeira versão enviava uma mensagem por acesso, e o benchmark mostrou dois problemas: a abertura ficou cerca de 33% mais lenta, e reiniciar o RabbitMQ sob carga perdeu 20.826 de 176.509 eventos. Agora o servidor envia grupos de até 100 eventos (ou a cada 50 ms) e reenvia o que não foi confirmado.

| Requisições por segundo | V4 | V5 | Diferença |
|---|---|---|---|
| Uma mensagem por acesso | 8.049 e 9.693 | 5.735 e 6.204 | -33% |
| Em grupos (atual) | 8.731 e 9.022 | 6.737 e 7.971 | -17% |

Com os grupos, a latência p95 foi de 8,9 ms na V4 e de 9,9 a 12,2 ms na V5. Mesmas condições do benchmark da V4, com 8 s por rodada.

Contagem final, incluindo uma rodada em que o worker foi morto à força e o RabbitMQ reiniciado durante a carga: **215.090 links abertos, 215.090 contados**.
