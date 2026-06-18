// scripts/setup-db.js
// Cria o schema no Postgres (Neon) e popula com dados de teste.
//
//   node scripts/setup-db.js          -> cria o que faltar e popula se estiver vazio (idempotente)
//   node scripts/setup-db.js --reset  -> APAGA tudo e recria do zero com dados de teste
//
// Le a connection string de process.env.DATABASE_URL (recomendado).

import 'dotenv/config';
import pg from 'pg';
const { Pool } = pg;

const connectionString =
  process.env.DATABASE_URL ||
  'postgresql://neondb_owner:npg_1ikY7sPQUauV@ep-raspy-thunder-adwwrdft-pooler.c-2.us-east-1.aws.neon.tech/teste-postgress?sslmode=require&channel_binding=require';

const pool = new Pool({ connectionString, ssl: { rejectUnauthorized: false } });

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS usuarios (
    id SERIAL PRIMARY KEY,
    nome TEXT NOT NULL,
    login TEXT UNIQUE NOT NULL,
    senha TEXT NOT NULL,
    papel TEXT NOT NULL DEFAULT 'jogador'
  );

  CREATE TABLE IF NOT EXISTS noites (
    id SERIAL PRIMARY KEY,
    nome TEXT NOT NULL,
    data TEXT NOT NULL,
    codigo_presenca TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'aberta',
    criada_em TEXT NOT NULL,
    fechada_em TEXT
  );

  CREATE TABLE IF NOT EXISTS presencas (
    id SERIAL PRIMARY KEY,
    noite_id INTEGER NOT NULL REFERENCES noites(id),
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    confirmada_em TEXT NOT NULL,
    UNIQUE (noite_id, usuario_id)
  );

  CREATE TABLE IF NOT EXISTS resultados (
    id SERIAL PRIMARY KEY,
    noite_id INTEGER NOT NULL REFERENCES noites(id),
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    posicao INTEGER NOT NULL,
    pontos_posicao INTEGER NOT NULL,
    bonus_presenca INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL,
    UNIQUE (noite_id, usuario_id)
  );

  CREATE TABLE IF NOT EXISTS tabela_pontos (
    posicao INTEGER PRIMARY KEY,
    pontos INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS config (
    chave TEXT PRIMARY KEY,
    valor TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS premios (
    id SERIAL PRIMARY KEY,
    nome TEXT NOT NULL,
    descricao TEXT,
    valor REAL NOT NULL DEFAULT 0,
    faixa TEXT NOT NULL DEFAULT 'mensal',
    criado_por INTEGER,
    ativo INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS escolhas_premio (
    id SERIAL PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    premio_id INTEGER NOT NULL REFERENCES premios(id),
    UNIQUE (usuario_id, premio_id)
  );

  CREATE TABLE IF NOT EXISTS orcamentos (
    intervalo TEXT PRIMARY KEY,
    valor REAL NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS premiacoes (
    id SERIAL PRIMARY KEY,
    faixa TEXT NOT NULL,
    periodo_ref TEXT NOT NULL,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    premio_id INTEGER NOT NULL REFERENCES premios(id),
    valor REAL NOT NULL DEFAULT 0,
    premiado_por INTEGER,
    data TEXT NOT NULL,
    UNIQUE (faixa, periodo_ref, usuario_id)
  );

  CREATE TABLE IF NOT EXISTS sessoes (
    token TEXT PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    criada_em TEXT NOT NULL
  );
`;

const DROP = `
  DROP TABLE IF EXISTS sessoes CASCADE;
  DROP TABLE IF EXISTS premiacoes CASCADE;
  DROP TABLE IF EXISTS escolhas_premio CASCADE;
  DROP TABLE IF EXISTS resultados CASCADE;
  DROP TABLE IF EXISTS presencas CASCADE;
  DROP TABLE IF EXISTS premios CASCADE;
  DROP TABLE IF EXISTS orcamentos CASCADE;
  DROP TABLE IF EXISTS tabela_pontos CASCADE;
  DROP TABLE IF EXISTS config CASCADE;
  DROP TABLE IF EXISTS noites CASCADE;
  DROP TABLE IF EXISTS usuarios CASCADE;
`;

async function contar(client, tabela) {
  const r = await client.query(`SELECT COUNT(*)::int AS n FROM ${tabela}`);
  return r.rows[0].n;
}

async function seed(client) {
  // Usuarios de teste (1 admin + alguns jogadores)
  if ((await contar(client, 'usuarios')) === 0) {
    await client.query('INSERT INTO usuarios (nome, login, senha, papel) VALUES ($1,$2,$3,$4)', [
      'Administrador', 'admin', 'admin123', 'admin',
    ]);
    for (const nome of ['Joao', 'Maria', 'Pedro', 'Ana', 'Lucas', 'Bia', 'Caio']) {
      await client.query('INSERT INTO usuarios (nome, login, senha, papel) VALUES ($1,$2,$3,$4)', [
        nome, nome.toLowerCase(), '123', 'jogador',
      ]);
    }
  }

  // Tabela de pontos por colocacao
  if ((await contar(client, 'tabela_pontos')) === 0) {
    const pts = [[1, 20], [2, 14], [3, 10], [4, 6], [5, 4], [6, 2], [7, 2]];
    for (const [p, v] of pts) {
      await client.query('INSERT INTO tabela_pontos (posicao, pontos) VALUES ($1,$2)', [p, v]);
    }
  }

  // Bonus de presenca
  await client.query(
    "INSERT INTO config (chave, valor) VALUES ('bonus_presenca', '2') ON CONFLICT (chave) DO NOTHING"
  );

  // Pool de premios de exemplo
  if ((await contar(client, 'premios')) === 0) {
    const premios = [
      ['Camisa Dilis', 'Camisa oficial da equipe', 80, 'mensal'],
      ['Vale combustivel', 'Vale de R$ 100 em combustivel', 100, 'trimestral'],
      ['Fone bluetooth', 'Fone sem fio', 150, 'mensal'],
      ['Caixa de som', 'Caixa de som portatil', 200, 'anual'],
      ['Day off', 'Um dia de folga', 0, 'semestral'],
    ];
    for (const [nome, desc, valor, faixa] of premios) {
      await client.query('INSERT INTO premios (nome, descricao, valor, faixa) VALUES ($1,$2,$3,$4)', [
        nome, desc, valor, faixa,
      ]);
    }
  }

  // Orcamentos por intervalo
  for (const i of ['mensal', 'trimestral', 'semestral', 'anual']) {
    await client.query('INSERT INTO orcamentos (intervalo, valor) VALUES ($1,0) ON CONFLICT (intervalo) DO NOTHING', [i]);
  }

  // Uma noite ja fechada de exemplo (pra ranking e historico mostrarem algo)
  if ((await contar(client, 'noites')) === 0) {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    const dataIso = d.toISOString().slice(0, 10);
    const agora = new Date().toISOString();
    const noiteRow = await client.query(
      `INSERT INTO noites (nome, data, codigo_presenca, status, criada_em, fechada_em)
       VALUES ($1,$2,$3,'fechada',$4,$5) RETURNING id`,
      ['Rodada de teste', dataIso, '4321', agora, agora]
    );
    const noiteId = noiteRow.rows[0].id;
    const tabela = { 1: 20, 2: 14, 3: 10, 4: 6, 5: 4, 6: 2, 7: 2 };
    const logins = ['joao', 'maria', 'pedro', 'ana'];
    for (let idx = 0; idx < logins.length; idx++) {
      const u = await client.query('SELECT id FROM usuarios WHERE login = $1', [logins[idx]]);
      const uid = u.rows[0].id;
      const posicao = idx + 1;
      const pts = tabela[posicao] || 0;
      await client.query('INSERT INTO presencas (noite_id, usuario_id, confirmada_em) VALUES ($1,$2,$3)', [noiteId, uid, agora]);
      await client.query(
        `INSERT INTO resultados (noite_id, usuario_id, posicao, pontos_posicao, bonus_presenca, total)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [noiteId, uid, posicao, pts, 2, pts + 2]
      );
    }
  }
}

async function main() {
  const reset = process.argv.includes('--reset');
  const client = await pool.connect();
  try {
    if (reset) {
      console.log('Apagando tabelas existentes...');
      await client.query(DROP);
    }
    console.log('Criando schema...');
    await client.query(SCHEMA);
    console.log('Populando dados de teste...');
    await seed(client);
    console.log('Pronto. Banco', reset ? 'recriado do zero' : 'verificado/populado', 'com sucesso.');
  } catch (e) {
    console.error('Falhou:', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
