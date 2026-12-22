# URL Shortener

Encurtador de URLs pequeno em funcionalidades, que evolui por versões para enfrentar problemas reais: persistência, concorrência, cache, mensageria e deploy.

## Rodando localmente

Requisitos: Node.js 24 e Docker.

```sh
docker compose up -d --wait   # PostgreSQL na porta 5433
cd Backend
npm install
cp .env.example .env
npm run migrate:deploy
npm run dev
```

Testes (sobem um PostgreSQL descartável, o Docker precisa estar aberto): `npm test`.

| Método | Rota | Resposta |
|---|---|---|
| POST | `/api/urls` com `{ "url": "..." }` | 201 se criou, 200 se a URL já existia |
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
