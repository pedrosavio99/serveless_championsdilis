# Champions Dilis (Netlify Functions + Neon Postgres + Vite)

Mesma aplicacao de antes, agora com:

- **Backend 100% serverless**: uma unica Netlify Function nativa (`netlify/functions/api.mjs`) responde tudo em `/api/*`. Sem Express, sem servidor.
- **Banco**: Neon Postgres (driver `pg`). Sessao guardada na tabela `sessoes`.
- **Front**: Vite (vanilla JS), mesma identidade visual da marca.

## 0. Pre-requisitos

- Node.js 18+
- Netlify CLI (so pra rodar/depoiar local):
  ```bash
  npm install -g netlify-cli
  ```

## 1. Instalar dependencias

```bash
npm install
```

## 2. Configurar o banco (variavel de ambiente)

A connection string fica em `.env` (nao vai pro Git). Ja deixei um `.env` preenchido com a string que voce passou, mas **troque a senha no painel do Neon** porque ela foi exposta em texto puro.

```bash
# .env
DATABASE_URL="postgresql://USUARIO:SENHA@HOST-pooler.REGIAO.aws.neon.tech/BANCO?sslmode=require"
```

## 3. Criar as tabelas e popular dados de teste

```bash
npm run db:setup     # cria o schema e popula se estiver vazio (idempotente)
# ou, pra zerar tudo e recriar do zero:
npm run db:reset
```

Isso cria as tabelas `usuarios, noites, presencas, resultados, tabela_pontos, config, premios, escolhas_premio, orcamentos, premiacoes, sessoes` e os dados de teste.

## 4. Rodar local

```bash
npm run dev
```

Isso roda `netlify dev`, que sobe o Vite e ja serve a function sob `/api` na mesma porta (normalmente http://localhost:8888). O front chama `/api/...` e funciona igual em producao.

> Sem o Netlify CLI da pra rodar so o front com `npm run dev:vite`, mas ai as rotas `/api` precisam de um `netlify functions:serve` na porta 8888 (o proxy do `vite.config.js` ja aponta pra la).

## 5. Build de producao (o que a Netlify roda)

```bash
npm run build        # gera dist/
```

## 6. Deploy na Netlify

1. Suba o repo no GitHub e conecte na Netlify (ou use `netlify deploy --prod`).
2. No painel da Netlify, em **Site settings -> Environment variables**, adicione:
   - `DATABASE_URL` = sua connection string do Neon
3. Build settings (ja vem do `netlify.toml`):
   - Build command: `npm run build`
   - Publish directory: `dist`
   - Functions directory: `netlify/functions`

Nao precisa de redirect pra `/api`: a function declara o proprio caminho com
`export const config = { path: '/api/*' }`.

## Usuarios de teste

- `admin` / `admin123` (super admin)
- `joao`, `maria`, `pedro`, `ana`, `lucas`, `bia`, `caio` (jogadores), senha `123`

## Estrutura

```
champions-dilis-netlify/
  index.html              # entrada do Vite
  src/
    app.js                # logica do front (igual ao original)
    styles.css            # identidade visual da marca
  netlify/functions/
    api.mjs               # BACKEND INTEIRO numa function nativa
  scripts/
    setup-db.js           # cria schema + seed no Postgres
  netlify.toml
  vite.config.js
  package.json
  .env / .env.example
```

## Notas

- Senhas em texto puro (so pra teste, igual ao original). Trocar por hash antes de producao.
- O pool do `pg` e reaproveitado entre invocacoes quentes; a conexao usa o endpoint `-pooler` do Neon, que ja faz pooling do lado do servidor.
- Resumo dos comandos:
  ```bash
  npm install        # dependencias
  npm run db:setup   # cria tabelas + seed
  npm run dev        # roda local (netlify dev)
  npm run build      # build de producao
  ```
