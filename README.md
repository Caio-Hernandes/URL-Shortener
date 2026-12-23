# URL Shortener

Encurtador de URLs pequeno em funcionalidades, que evolui por versões para enfrentar problemas reais: persistência, concorrência, cache, mensageria e analytics.

Qualquer pessoa encurta um link, sem cadastro. O administrador acompanha os acessos em um dashboard.

![Um link longo é digitado, encurtado e copiado](docs/images/encurtar.gif)

- **Sem links duplicados**, mesmo com várias requisições simultâneas para a mesma URL.
- **Abertura de links pelo cache**, que continua funcionando se o Redis cair.
- **Acessos contados em segundo plano**, com RabbitMQ e um worker, sem atrasar o redirecionamento.
- **Decisões com números:** cada versão registra o problema, a solução, o custo e as medições.

**Tecnologias:** TypeScript, Node.js, Express, PostgreSQL, Prisma, Redis, RabbitMQ, React, Vite, Docker, Caddy, Vitest, Testcontainers, k6 e GitHub Actions.

**Conteúdo:** [Telas](#telas) · [Como rodar](#como-rodar) · [Principais decisões](#principais-decisões) · [Arquitetura](#arquitetura) · [API](#api) · [Testes e CI](#testes-e-ci) · [Evolução por versões](#v1-encurtador-básico) · [Docker e HTTPS](#docker-e-https) · [O que falta](#o-que-falta)

## Telas

Imagens da aplicação rodando em `localhost`, com dados de exemplo.

**Dashboard:** escolher um dia no gráfico, trocar o período e mudar o tema.

![Dashboard com gráficos por dia, troca de período e tema escuro](docs/images/dashboard.gif)

| Tema claro | Tema escuro |
|---|---|
| ![Dashboard completo no tema claro](docs/images/dashboard-claro.png) | ![Dashboard completo no tema escuro](docs/images/dashboard-escuro.png) |

| Link inexistente | No celular | Dashboard no celular |
|---|---|---|
| <img src="docs/images/link-inexistente.png" width="440" alt="Página vermelha com o título Esse link não existe"> | <img src="docs/images/celular-encurtar.png" width="190" alt="Página de encurtar no celular"> | <img src="docs/images/celular-dashboard.png" width="190" alt="Dashboard no celular, no tema escuro"> |

## Como rodar

Há dois arquivos do Compose, um para cada situação. Use **um ou outro**: nenhum depende do outro.

| | `compose.prod.yaml` | `compose.yaml` |
|---|---|---|
| Para quê | Ver a aplicação completa funcionando | Programar |
| O que sobe | Tudo: Caddy, servidor com as páginas, worker, PostgreSQL, Redis e RabbitMQ | Só PostgreSQL, Redis e RabbitMQ |
| Servidor, worker e páginas | Compilados, dentro de contêineres | `npm run dev`, recarregando a cada mudança |
| Migrations | Sozinhas, ao subir | `npm run migrate:deploy` |
| Endereço | `http://localhost` | `http://localhost:5173` |
| Portas abertas | 80 e 443, só do Caddy | 5433, 6380, 5673 e 15673 (painel do RabbitMQ), só para a própria máquina |
| Configuração | `.env` na raiz | `Backend/.env` |
| Precisa de | Docker | Docker e Node.js 24 |

Os dados são separados: um link criado em um não aparece no outro.

### Aplicação completa

```sh
cp .env.example .env   # preencha ADMIN_API_KEY, POSTGRES_PASSWORD e RABBITMQ_PASSWORD
docker compose -f compose.prod.yaml up -d --build
```

Abra `http://localhost`. O dashboard fica em `/admin`, e a senha é a `ADMIN_API_KEY`. As portas 80 e 443 precisam estar livres.

As senhas do PostgreSQL e do RabbitMQ são gravadas na primeira subida; mudá-las depois só no `.env` impede a conexão. Para parar, `docker compose -f compose.prod.yaml down`. Com `-v`, os dados são apagados.

### Desenvolvimento

```sh
docker compose up -d --wait
cd Backend
npm install
cp .env.example .env   # preencha ADMIN_API_KEY
npm run migrate:deploy
npm run dev            # servidor, na porta 3000
```

Em outros dois terminais:

```sh
cd Backend
npm run dev:worker     # worker de analytics
```

```sh
cd Frontend
npm install
npm run dev            # páginas, na porta 5173
```

O Vite entrega as páginas e repassa `/api` para o servidor. Os links curtos usam a porta 3000, que é a `BASE_URL` de desenvolvimento.

## Principais decisões

| Decisão | Motivo | O que custou |
|---|---|---|
| [Monólito modular e um worker](#arquitetura) | O tamanho do projeto não justifica microsserviços | Servidor e páginas são publicados juntos |
| [A mesma URL gera sempre o mesmo link](#corrida-na-criação) | Repetir um envio é seguro, e o banco guarda menos | Não dá para ter estatísticas por criador |
| [Sqids sobre uma sequence](#geração-do-código) | Códigos curtos e sem colisão | O alfabeto não pode mudar |
| Redirecionar com 302, não 301 | Com 301, o navegador guarda o destino e o acesso deixa de ser contado | Toda abertura passa pelo servidor |
| [Redis opcional em tempo de execução](#v4-performance) | O cache acelera, mas não pode derrubar o site | Com ele fora, o rate limit vale por instância |
| [RabbitMQ para contar acessos](#por-que-rabbitmq) | A contagem não atrasa nem derruba a abertura | Mais um serviço e cerca de 17% da vazão |
| [Sessão assinada em cookie](#login-do-administrador) | Um único administrador, sem tabela de usuários | Não dá para encerrar só uma sessão |
| [Páginas entregues pelo Express](#docker-e-https) | Páginas, API e links no mesmo endereço, sem CORS | Mudar uma cor exige gerar a imagem de novo |
| [Caddy, e não Nginx](#docker-e-https) | Certificado HTTPS automático | Menos conhecido |

## Arquitetura

```mermaid
flowchart LR
  N[Navegador] -->|HTTPS| C[Caddy]
  C --> S[Servidor Express<br/>páginas, API e links]
  S -->|cache e rate limit| R[(Redis)]
  S -->|links e relatórios| P[(PostgreSQL)]
  S -->|acessos em grupos| Q[[RabbitMQ]]
  Q --> W[Worker]
  W -->|grava em lotes| P
```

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

## API

| Método | Rota | Resposta |
|---|---|---|
| POST | `/api/urls` com `{ "url": "..." }` | 201 se criou, 200 se a URL já existia, 429 acima do limite por IP |
| GET | `/:code` | 302 para a URL original |
| GET | `/api/health` | 200 se o processo está no ar |
| GET | `/api/urls?limit=&cursor=` | Todos os links, do mais novo ao mais antigo, com o total de acessos |
| GET | `/api/urls/:code/stats?period=` | Total e acessos por dia de um link |
| GET | `/api/analytics/overview?period=` | Links criados, acessos e taxa de conversão, com o período anterior |
| GET | `/api/analytics/top-urls?period=&limit=` | Links mais acessados |
| GET | `/api/analytics/top-domains?period=&limit=` | Domínios mais encurtados |
| GET | `/api/analytics/timeseries?period=&interval=` | Links criados e acessos ao longo do tempo |
| GET | `/api/analytics/devices?period=` | Acessos por tipo de aparelho |
| GET | `/api/analytics/referrers?period=&limit=` | Sites de onde vieram os acessos |
| POST | `/api/admin/session` | Entrar: recebe `{ "key": "..." }` e devolve o cookie de sessão |
| GET | `/api/admin/session` | 204 se há sessão válida, 401 se não |
| DELETE | `/api/admin/session` | Sair |

`GET /api/urls`, `/stats` e `/api/analytics/*` são do administrador: exigem o cookie de sessão ou `Authorization: Bearer <ADMIN_API_KEY>`. `period` aceita `7d`, `30d` (padrão) e `90d`; `interval` aceita `day` (padrão), `week` e `month`; `limit` vai de 1 a 100 (padrão 10). Na lista de links, envie o `nextCursor` recebido como `cursor` para ver a próxima página.

Se o banco estiver indisponível, as rotas de link respondem 503 com `Retry-After`.

## Testes e CI

| Pasta em `Backend/tests` | O que testa | Comando |
|---|---|---|
| `unit/` | Uma função sozinha, sem rede nem Docker | `npm run test:unit` |
| `integration/` | Rotas, regras e gravação, em geral com PostgreSQL, Redis e RabbitMQ de verdade | `npm run test:integration` |
| `e2e/` | Servidor e worker compilados, em processos separados, usados só por HTTP | `npm run test:e2e` |

Integração e E2E precisam do Docker aberto: o Testcontainers sobe os serviços em contêineres descartáveis. A maior parte dos testes é de integração, porque o risco do projeto está na conversa com esses serviços. Um banco falso esconderia, por exemplo, o deadlock descrito na V5.

O E2E cobre o que os outros não alcançam: o caminho completo até as estatísticas, a queda do worker e o encerramento gracioso. Este último é pulado no Windows, que não tem `SIGTERM`.

A pipeline (`.github/workflows/ci.yml`, GitHub Actions) roda a cada push na `main` e em pull requests, com cinco jobs em paralelo: tipos e build do frontend; tipos, build e unitários do backend; integração; E2E; Docker.

O job do Docker sobe o `compose.prod.yaml` do zero, por HTTPS, cria um link, abre e espera o acesso aparecer nas estatísticas. Ele existe porque uma imagem pode ser gerada sem erro e mesmo assim não iniciar: aconteceu aqui, quando o client do Prisma saiu com a extensão errada nos imports.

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

## V5: mensageria e analytics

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

### Por que RabbitMQ

Redirecionar é a função principal do sistema, e contar acessos não pode atrasá-la nem derrubá-la. A fila separa as duas coisas: o servidor avisa que um link foi aberto, e o aviso espera até o worker gravar, mesmo que o worker ou o banco estejam fora do ar.

| Alternativa | Vantagem | Por que não foi escolhida |
|---|---|---|
| Gravar no banco a cada abertura | Nenhuma peça nova | Uma gravação por acesso, o que desfaz o ganho do cache |
| Juntar na memória do servidor e gravar em lotes | A mais simples e rápida, sem serviço extra | Se o servidor cair, perde tudo o que ainda não gravou; com o banco fora, os acessos se acumulam no próprio servidor |
| Redis Streams | O Redis já faz parte do projeto | Ele está configurado como cache: não grava em disco e descarta chaves quando a memória enche |

**Era necessário?** Para o volume atual, não. Juntar na memória bastaria, e perder alguns acessos em uma estatística não é grave. O RabbitMQ foi escolhido porque permite aumentar o número de workers sem mexer no servidor e porque praticar mensageria com falhas reais é um objetivo do projeto. O custo é um serviço a mais para manter e cerca de 17% da vazão de abertura.

A fila também não elimina toda perda: os eventos ficam na memória do servidor por até 50 ms antes do envio e até o RabbitMQ confirmar o recebimento.

### Os eventos em grupos

A primeira versão enviava uma mensagem por acesso, e o benchmark mostrou dois problemas: a abertura ficou cerca de 33% mais lenta, e reiniciar o RabbitMQ sob carga perdeu 20.826 de 176.509 eventos. Agora o servidor envia grupos de até 100 eventos (ou a cada 50 ms) e reenvia o que não foi confirmado.

| Requisições por segundo | V4 | V5 | Diferença |
|---|---|---|---|
| Uma mensagem por acesso | 8.049 e 9.693 | 5.735 e 6.204 | -33% |
| Em grupos (atual) | 8.731 e 9.022 | 6.737 e 7.971 | -17% |

Com os grupos, a latência p95 foi de 8,9 ms na V4 e de 9,9 a 12,2 ms na V5. Mesmas condições do benchmark da V4, com 8 s por rodada.

Contagem final, incluindo uma rodada em que o worker foi morto à força e o RabbitMQ reiniciado durante a carga: **215.090 links abertos, 215.090 contados**.

### Rotas de analytics

Leem de `access_daily`, já somada por dia, e não da tabela de eventos. Tempo mediano de três execuções locais, com 300 mil links e 3 milhões de linhas em `access_daily`:

| Consulta | 7 dias | 30 dias | 90 dias |
|---|---|---|---|
| Visão geral | 155 ms | 341 ms | 1.116 ms |
| Mais acessados | 37 ms | 218 ms | 369 ms |
| Domínios | 98 ms | 429 ms | 210 ms |
| Série temporal | 24 ms | 49 ms | 116 ms |
| Um link | 4 ms | 3 ms | 3 ms |
| Aparelhos | 7 ms | 10 ms | 84 ms |
| Sites de origem | 6 ms | 10 ms | 97 ms |

A visão geral lê o dobro do período, para comparar com o anterior. É a consulta mais próxima do limite de 2 s e a primeira a otimizar se o volume crescer.

Aparelhos e origens vêm de `access_sources_daily`, uma segunda soma diária (por aparelho e site, sem separar por link), gravada no mesmo comando que `access_daily`.

Um período de 365 dias foi testado e descartado: a lista de mais acessados passou do limite de 2 s por consulta. Se for necessário, o caminho é uma segunda agregação, por mês.

**Deadlock na gravação:** dois workers que recebiam os mesmos eventos em ordens diferentes podiam travar um ao outro, cada um esperando um evento já inserido pelo outro. Gravar sempre em ordem de `id` resolveu: num teste com três lotes simultâneos disputando os mesmos eventos, foram 16 falhas em 9 rodadas sem a ordenação e nenhuma em 362 com ela.

**Paginação:** `GET /api/urls` usa cursor, e não número de página. Cada resposta traz `nextCursor`, o código do último link; enviado como `cursor`, ele busca os links criados antes daquele. `null` indica a última página.

| | Número de página | Cursor (atual) |
|---|---|---|
| Páginas distantes | O banco lê e descarta tudo o que vem antes | Custo parecido em qualquer página |
| Link criado durante a navegação | Desloca a lista e repete itens | Não afeta as próximas páginas |
| Pular direto para uma página | Permite | Não permite, só avançar |

Para saber se há próxima página sem uma consulta a mais, o servidor busca um link além do limite e o descarta.

A **taxa de conversão** é a fração dos links criados no período que já foi aberta ao menos uma vez.

**Robôs não entram nos totais.** Ao colar um link no WhatsApp ou no Telegram, o aplicativo o abre sozinho para montar a prévia. Esses acessos são reconhecidos pelo user-agent, ficam guardados em `access_events` como `bot` e não somam em `access_daily`. Só dá para reconhecer quem se identifica: um robô que se passe por navegador conta como pessoa.

### Login do administrador

O dashboard roda no navegador, onde qualquer código pode ser lido, então a chave não pode ficar nele. O administrador a digita uma vez e recebe uma sessão de 8 horas em um cookie `HttpOnly`, que o JavaScript da página não lê.

A sessão é `<vencimento>.<assinatura>`, assinada com HMAC-SHA256. É a ideia de um JWT, sem os campos que um único administrador não usaria. Não há tabela de usuários nem consulta ao banco para validá-la. O custo: não dá para encerrar uma sessão específica antes do vencimento; trocar `ADMIN_API_KEY` e reiniciar o servidor encerra todas.

O login aceita 5 tentativas por minuto por IP.

### Frontend

React com Vite: `/` encurta um link e `/admin` mostra o dashboard: totais, acessos e links criados por dia, rankings, origens, aparelhos e a lista de links. A senha é pedida em um popup sobre a página de encurtar. São duas páginas, então não há biblioteca de rotas.

**Gráficos sem biblioteca:** são colunas em HTML e CSS. Uma biblioteca pesaria mais que o resto da página para desenhar retângulos. Acessos e links criados têm escalas muito diferentes, então são dois gráficos com os mesmos dias, e não um gráfico com dois eixos, que sugeriria uma relação inexistente. Os mesmos números estão em uma tabela, para leitores de tela.

**Uma requisição por informação:** o dashboard faz seis ao mesmo tempo a cada troca de período. Só a última troca vale, e os números antigos ficam na tela até os novos chegarem. O custo: se uma falhar, nenhuma parte é atualizada.

**Tema claro e escuro:** segue o sistema até a pessoa escolher no botão; a escolha fica no `localStorage`. O `ThemeContext` guarda o tema e o CSS troca as cores por variáveis, sem redesenhar componentes. Um script curto no `index.html` aplica o tema antes da primeira pintura, para a página não piscar na cor errada. O vermelho da marca tem contraste de só 3,2 sobre o preto, então erros e gráfico usam tons mais claros no tema escuro.

**Link inexistente:** quem abre no navegador vê a página de encurtar com o título "Esse link não existe."; `curl` e outros clientes continuam recebendo JSON. O servidor decide pelo cabeçalho `Accept`, e a resposta é 404 nos dois casos.

**Páginas e links no mesmo endereço:** `GET /:code` captura qualquer caminho de um nível, então `/admin` é declarada antes. Só isso não bastava: o Express ignora maiúsculas nas rotas, e o link de número 472.179 recebe o código `ADMiN`. Quem o abrisse cairia no painel. As rotas das páginas diferenciam maiúsculas, e um teste cobre esse caso.

## Docker e HTTPS

Até a V5, a aplicação só rodava com `npm run dev`. Esta etapa a empacotou para subir inteira com um comando, em qualquer máquina com Docker.

| Problema | Solução | Trade-off |
|---|---|---|
| Subir tudo exigia Node.js, quatro terminais e migrations à mão | `compose.prod.yaml` com a aplicação completa | Um segundo arquivo do Compose para manter |
| O servidor do Vite é só para desenvolvimento | O `Dockerfile` compila o React, e o Express entrega os arquivos | Front e API são publicados juntos |
| A imagem tinha 730 MB, com a CLI do Prisma e o TypeScript | Só dependências de produção: 381 MB | As migrations precisam de outra imagem, de 1,34 GB |
| O servidor podia subir antes de as tabelas existirem | O serviço `migrate` roda antes; se falhar, servidor e worker não começam | A subida demora alguns segundos a mais |
| Sem HTTPS, a senha do admin viajaria sem criptografia | Caddy na frente, com certificado automático | Mais um contêiner e parte da vazão |
| Atrás do proxy, todos os visitantes teriam o mesmo IP e o mesmo limite | `TRUSTED_PROXIES=1` | Um valor maior que o real deixaria forjar o IP |

**Uma imagem, dois processos:** servidor e worker usam a mesma imagem, com comandos diferentes. Duas imagens repetiriam quase todo o conteúdo.

**Por que as páginas não têm um contêiner próprio:** compilado, o React é só um conjunto de arquivos, e qualquer servidor HTTP os entrega. O Express já sabe o que é página, o que é link e quando mostrar "Esse link não existe."; um Nginx só para o front repetiria essas regras.

**HTTPS:** o Caddy é a única porta de entrada. Se a `BASE_URL` começar com `https://`, ele obtém e renova o certificado do domínio e redireciona quem chega por HTTP. Também comprime as respostas: o JavaScript cai de 232 para 75 KB. Com `http://localhost`, funciona sem certificado. O HTTPS foi testado com um certificado local do próprio Caddy; o público depende de um domínio.

**IP do visitante:** o Caddy acrescenta o endereço real em `X-Forwarded-For`, e o Express usa só o que veio dele. O padrão é não confiar em nenhum proxy, porque, sem um na frente, qualquer pessoa poderia escrever esse cabeçalho e escapar do limite. Testes cobrem os dois casos.

**PostgreSQL no mesmo Compose:** o plano inicial era um banco hospedado, para poupar memória. As medições mostraram que ele cabe, e um comando passou a bastar.

### Memória

Os limites foram pensados para uma máquina de 1 GB. Pico de cada contêiner, em MiB, com 50 usuários virtuais do k6 abrindo links, o dashboard consultado sem parar e todos dividindo 2 CPUs, sem o Caddy:

| | Limite | Parado | Sob carga | Carga, worker parado |
|---|---|---|---|---|
| Servidor | 224 | 50 | 79 | 79 |
| Worker | 160 | 18 | 55 | - |
| PostgreSQL | 256 | 59 | 149 | 157 |
| Redis | 64 | 6 | 7 | 8 |
| RabbitMQ | 256 | 85 | 91 | 100 |
| **Pico da soma** | | **217** | **381** | **339** |

Rodadas de 12 a 15 s, lidas pelo `docker stats`, com 100 mil links. Não medem o crescimento ao longo de dias nem o que o sistema operacional ocupa.

- **Aberturas:** todas responderam, e os 126.804 acessos foram contados, inclusive os feitos com o worker parado.
- **Dashboard:** 5 de 60 consultas de 90 dias passaram do limite de 2 s e receberam 503. Sem carga, todas ficaram abaixo de 0,6 s. É o custo de dividir a CPU com o banco.
- **Com o Caddy, por HTTPS:** ele usou até 30 MiB, e o pico da soma foi de 339 MiB. A vazão caiu de 4.565 para 2.381 aberturas por segundo, com p95 de 42 ms, porque a criptografia e o repasse disputam as mesmas 2 CPUs.

## O que falta

- **Deploy:** adiado. A aplicação está pronta para uma máquina com Docker; faltam o domínio e a hospedagem.
- **Backup do PostgreSQL:** necessário antes de publicar. Os links são o único dado que não dá para recriar.
- **Retenção de `access_events`:** a tabela guarda um registro por acesso e cresce sem limite.
- **V6:** várias instâncias atrás do Caddy, logs estruturados, métricas e deploy automático.
