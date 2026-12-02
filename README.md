# API da Livraria

API em TypeScript com Hono, Cloudflare Workers, D1 e Better Auth. O projeto usa
npm para dependências e acessa o D1 pela API REST da Cloudflare.

Todos os dados persistentes da aplicação ficam no D1 remoto. Não há fallback
para banco local ou armazenamento local no navegador. Os logs são enviados
somente ao Redis remoto; se o Redis estiver indisponível, não é criado um
arquivo ou outra cópia alternativa.

## Requisitos

- Node.js e npm
- Conta Cloudflare e Wrangler autenticado (`npx wrangler login`)
- Redis REST no Upstash para armazenamento dos logs

## Começar

```sh
npm install
npx wrangler d1 create website
```

Copie `.dev.vars.example` para `.dev.vars` e configure `ACCOUNT_ID`,
`DATABASE_ID` e `API_TOKEN` com os dados do D1. Defina também um segredo Better
Auth aleatório com pelo menos 32 caracteres.

Para executar migrations com Wrangler, configure o binding remoto no
`wrangler.toml` usando o ID real do banco:

```toml
[[d1_databases]]
binding = "MIGRATIONS_DB"
database_name = "website"
database_id = "<ID do banco D1>"
migrations_dir = "./migrations"
```

O Worker consulta D1 pela API REST com as variáveis de ambiente; esse binding é
usado pelo Wrangler para localizar o banco ao aplicar migrations. Depois aplique
as migrations:

```sh
npm run db:remote
npm run dev
```

Preencha também `UPSTASH_REDIS_REST_URL` e `UPSTASH_REDIS_REST_TOKEN` para
armazenar os logs no Redis. Sem essas credenciais ou se o serviço estiver
indisponível, os logs não serão armazenados; não há cópia local ou fallback.
`BETTER_AUTH_TRUSTED_ORIGINS` aceita uma lista separada por vírgulas de origens
exatas. Origens do Codespaces ou de produção devem ser declaradas explicitamente;
não há liberação automática de domínios amplos. Nunca versione tokens ou
`.dev.vars`.

## Banco de dados e desenvolvimento local

O projeto usa Cloudflare D1 remoto por meio da API REST e Upstash Redis para
armazenar logs. A conta Cloudflare continua necessária para o D1 e para aplicar
migrations; isso não significa que a aplicação seja implantada como Worker.

Para preparar o ambiente local, copie `.dev.vars.example` para `.dev.vars`,
preencha as credenciais e execute:

```sh
npm ci
npm run db:remote
npm run dev
```

O binding D1 em `wrangler.toml` é usado pelo Wrangler somente para localizar o
banco ao aplicar migrations e executar o ambiente local. A função hospedada na
Vercel acessa o D1 pela API REST e não depende desse binding em runtime.

## Implantação na Vercel

A implantação da aplicação deve ser feita pela integração do repositório com a
Vercel. Use a raiz do projeto `/`, Node.js 22.x, instalação `npm ci`, build
`npm run build` e diretório de saída `dist`. A configuração está versionada em
`vercel.json`; a API Hono é executada pela função Node em
`api/[...path].ts`, enquanto o frontend Vite é servido como arquivos estáticos.

Cadastre as variáveis abaixo no painel da Vercel, sem prefixo `VITE_`:

- `ACCOUNT_ID`, `DATABASE_ID` e `API_TOKEN` para o D1 remoto.
- `BETTER_AUTH_SECRET` (segredo aleatório com pelo menos 32 caracteres),
  `BETTER_AUTH_URL` e, se necessário, `BETTER_AUTH_TRUSTED_ORIGINS`.
- `UPSTASH_REDIS_REST_URL` e `UPSTASH_REDIS_REST_TOKEN` para os logs.

Em Preview, configure as variáveis `PREVIEW_*` documentadas em
`.env.example`, usando D1 e Redis isolados e credenciais próprias. A URL de
autenticação de Preview é derivada do domínio exato fornecido pela Vercel.
Em Production, configure as variáveis sem prefixo no escopo Production.

As migrations não são executadas durante o build nem dentro da função
serverless. Aplique as migrations pendentes no D1 de destino antes de habilitar
os empréstimos. Nunca use o banco de produção para validar operações de escrita
em Preview.

Não use `wrangler deploy` para publicar a aplicação: o destino de hospedagem
do site e da API é a Vercel. O Wrangler permanece como ferramenta auxiliar para
desenvolvimento local e migrations do D1.

## Rotas

- `GET /api/health` verifica se a API está ativa
- `GET /api/books` lista livros
- `GET /api/books/:id` consulta um livro
- `POST /api/books` cria um livro
- `PUT /api/books/:id` atualiza um livro
- `DELETE /api/books/:id` remove um livro
- `GET /api/loans` consulta solicitações, empréstimos e disponibilidade visíveis
- `GET /api/loans/history/users/:userId` consulta o histórico do próprio usuário
  (admin pode consultar qualquer pessoa)
- `GET /api/loans/history/books/:bookId` consulta o histórico do livro
  (usuários veem apenas os próprios empréstimos; admin vê todos)
- `POST /api/loans/requests` solicita empréstimo de um livro físico
- `POST /api/loans/requests/:id/decision` aprova ou recusa uma solicitação (admin)
- `POST /api/loans/:id/return-request` solicita a devolução do próprio empréstimo
- `POST /api/loans/:id/return-confirmation` registra imediatamente a devolução de qualquer empréstimo ativo (admin)
- `GET /api/settings` consulta o nome e a imagem padrão da biblioteca
- `PUT /api/settings` altera configurações da biblioteca (somente admin)
- `PUT /api/users/:id/role` altera o papel de uma pessoa (somente admin)
- `PUT /api/users/:id/degree` altera o grau de uma pessoa (somente admin)
- `GET /api/system-logs` consulta logs recentes (somente admin)

As configurações gerais ficam na página administrativa “Configurações da
Biblioteca”; o perfil permanece dedicado à conta pessoal. Logs de diagnóstico
são apresentados com descrições simples e armazenados somente no Redis. Cada
registro possui expiração individual de sete dias; o índice Redis contém apenas
identificadores dos registros.

Os livros possuem `title`, `author`, `format`, `publisher`, `published_at`,
`minimum_degree` e, opcionalmente, `isbn`, `description`, `access_url` e
`image_url`. Livros online exigem `access_url`; livros físicos não possuem link
de acesso. Usuários comuns visualizam apenas livros cujo grau mínimo seja
compatível com seu grau e livros físicos sem empréstimo ativo. Essa restrição
também é aplicada ao endpoint de consulta por ID; administradores continuam
com acesso ao catálogo completo. O catálogo do usuário é atualizado ao voltar
à aba e periodicamente enquanto está aberto.

As migrations `0009` e `0010` criam as tabelas de empréstimos e normalizam graus
legados inválidos. A migration `0011` restringe a criação de empréstimos a
usuários comuns. Aplique todas no D1 antes de usar os empréstimos.

Livros físicos podem ser solicitados para empréstimo. A aprovação administrativa
inicia o prazo configurado (30 dias por padrão); o usuário pode pedir a
devolução, mas um administrador também pode registrá-la diretamente, sem aguardar
essa solicitação. O sistema salva a data da devolução, o administrador
responsável e a multa calculada em centavos por dia de atraso. Prazo e multa
diária podem ser alterados por administradores em “Configurações da Biblioteca”.
Administradores não podem solicitar nem reservar livros; a promoção de uma
pessoa a administradora é bloqueada enquanto ela tiver empréstimos ativos ou
solicitações pendentes. Solicitações e empréstimos mantêm um histórico, e
índices únicos no D1 impedem solicitações pendentes ou empréstimos ativos
duplicados para o mesmo livro.

Alterações de função passam pela rota protegida `/api/users/:id/role`; os
endpoints do plugin Better Auth que poderiam alterar diretamente a função estão
desativados para preservar essa verificação.

Os históricos de usuário e livro são derivados dos registros permanentes de
empréstimo no D1. Usuários autenticados consultam apenas os próprios registros;
administradores podem consultar o histórico completo e abrir os detalhes de
qualquer leitor a partir do histórico de um livro.

Todas as rotas `/api/books` exigem uma sessão Better Auth. Consultas são
permitidas para usuários autenticados; criação, edição e exclusão verificam no
backend a role da sessão e retornam `403` para quem não for `admin`. A
autenticação e as sessões usam o D1 remoto configurado pelas variáveis de
ambiente. O binding D1 em `wrangler.toml` é usado pelo Wrangler para localizar o banco
nas migrations e no desenvolvimento local; a função da Vercel não depende
desse binding nem de arquivos `.env` locais. O login por username aceita somente seis dígitos.