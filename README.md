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
npm ci
npm run build
```

Use `.env.example` como referência para criar `.env` localmente e configure `ACCOUNT_ID`,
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
`.env`.

## D1 e implantação

As consultas e operações de livros ficam em `src/db/books.ts`; a migration
inicial está em `migrations/`. O Worker usa `src/db/rest-d1.ts` para consultar o
D1 e não depende de um binding em tempo de execução. O binding D1 no Wrangler é
necessário para que o comando de migrations localize o banco remoto.

Após configurar o binding D1 e autenticar o Wrangler:

```sh
npm run db:remote
npm run deploy
```

## Implantação na Vercel

O frontend usa Vite e é publicado como arquivos estáticos em `dist/`. A API Hono
é encaminhada por uma única função Node.js em `api/[...path].ts`; o rewrite em
`vercel.json` mantém os caminhos `/api/*` originais para o roteador Hono. O
adaptador injeta as variáveis de ambiente da função no backend, sem expor
credenciais ao bundle do navegador.

Conecte o repositório à Vercel com a raiz do projeto na pasta principal. A
configuração versionada define o preset Vite, `npm ci`, `npm run build` e a
saída `dist/`. As funções usam Node.js 22.x. Não é necessário configurar
servidores permanentes, armazenamento local ou um banco adicional.

Cadastre estas variáveis no painel da Vercel, sem prefixo `VITE_`:

- `ACCOUNT_ID`, `DATABASE_ID` e `API_TOKEN` para o D1 remoto.
- `BETTER_AUTH_SECRET` (segredo aleatório com pelo menos 32 caracteres),
  `BETTER_AUTH_URL` e, se necessário, `BETTER_AUTH_TRUSTED_ORIGINS` para
  origens adicionais exatas. A origem de `BETTER_AUTH_URL` já é confiável.
- `UPSTASH_REDIS_REST_URL` e `UPSTASH_REDIS_REST_TOKEN` para logs remotos.
- `GOOGLE_BOOKS_API_KEY` para a consulta por ISBN. Esta é a única variável nova
  necessária para uma instalação de Production que já possui as demais credenciais.
  O mesmo nome é usado em Preview quando a variável também estiver disponível
  nesse escopo, sem prefixo adicional.

O domínio canônico de Production é `https://website-mu-flax-55.vercel.app/`.
Confira que o valor **já configurado** de `BETTER_AUTH_URL` na Vercel corresponde
a essa origem (sem caminho adicional); o código não consegue alterar variáveis
já salvas no painel. `BETTER_AUTH_TRUSTED_ORIGINS` é opcional para origens extras.
As variáveis de Redis são opcionais em tempo de execução: sem Redis, os logs
ficam indisponíveis, mas login e operações da biblioteca continuam ativos.

Production e Preview usam exatamente os mesmos nomes de variáveis de `.env`.
A origem de autenticação de Preview é derivada de `VERCEL_URL`, fornecida pela
plataforma. Credenciais idênticas nos dois escopos acessam os mesmos dados remotos.
Em Development, `BETTER_AUTH_URL` e `BETTER_AUTH_TRUSTED_ORIGINS` devem apontar
para as origens locais usadas no desenvolvimento.

As migrations não são executadas durante o build ou em uma função serverless.
Antes de habilitar o sistema de empréstimos, aplique as migrations pendentes no
D1 remoto de destino pelo procedimento administrativo apropriado. Não conecte
Preview a dados de produção para validar operações de escrita.

Configure as variáveis do Upstash como secrets no Worker antes da implantação:

```sh
npx wrangler secret put API_TOKEN
npx wrangler secret put UPSTASH_REDIS_REST_URL
npx wrangler secret put UPSTASH_REDIS_REST_TOKEN
npx wrangler secret put BETTER_AUTH_SECRET
```

Configure `ACCOUNT_ID`, `DATABASE_ID` e `BETTER_AUTH_URL` como variáveis do
Worker. `BETTER_AUTH_URL` deve apontar para a URL pública da aplicação; informe
também as origens públicas exatas em `BETTER_AUTH_TRUSTED_ORIGINS`. Para criar o
primeiro administrador, cadastre uma conta e
promova-a manualmente no D1; novos cadastros sempre recebem `role = 'user'`:

```sh
npx wrangler d1 execute website --remote --command="UPDATE user SET role = 'admin' WHERE email = 'admin@exemplo.com'"
```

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
ambiente. O binding D1 em `wrangler.toml` é usado pelo Wrangler para migrations
e execução de Worker; a função da Vercel não depende desse binding nem de
arquivos `.env` locais. O login por username aceita somente seis dígitos.
