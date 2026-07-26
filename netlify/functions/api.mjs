// netlify/functions/api.mjs
// Backend INTEIRO do Champions Dilis numa unica Netlify Function nativa (v2).
// Sem Express, sem servidor: a propria Netlify roteia /api/* pra ca (config.path no final).
// Banco: Neon Postgres via driver pg. Sessao guardada na tabela "sessoes".

import crypto from 'node:crypto';
import pg from 'pg';
const { Pool } = pg;

// ---- Conexao (reaproveitada entre invocacoes quentes) ----
const connectionString =
  process.env.DATABASE_URL ||
  'postgresql://neondb_owner:npg_1ikY7sPQUauV@ep-raspy-thunder-adwwrdft-pooler.c-2.us-east-1.aws.neon.tech/teste-postgress?sslmode=require&channel_binding=require';

const pool =
  globalThis.__championsPool ||
  new Pool({ connectionString, ssl: { rejectUnauthorized: false }, max: 3 });
globalThis.__championsPool = pool;

// Helpers de query no estilo do better-sqlite3, mas assincronos.
const get = async (text, params) => (await pool.query(text, params)).rows[0] || null;
const all = async (text, params) => (await pool.query(text, params)).rows;
const run = (text, params) => pool.query(text, params);

// ---- Respostas e erros ----
const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };
const ok = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
class HttpError extends Error {
  constructor(status, erro) { super(erro); this.status = status; this.erro = erro; }
}
const falha = (status, erro) => { throw new HttpError(status, erro); };

const FAIXAS = ['mensal', 'trimestral', 'semestral', 'anual'];
const novoToken = () => crypto.randomBytes(24).toString('hex');
const gerarCodigo = () => String(Math.floor(1000 + Math.random() * 9000));

async function bonusPresenca() {
  const r = await get("SELECT valor FROM config WHERE chave = 'bonus_presenca'");
  return r ? parseInt(r.valor, 10) : 0;
}

// Interpreta o ref (YYYY-MM-DD) por componentes, SEM passar por UTC.
// Antes usavamos new Date(ref): "2026-08-01" era lido como meia-noite UTC e,
// em qualquer fuso atras de UTC (ex.: UTC-3 no Brasil), voltava para 31/07,
// jogando o periodo inteiro para o mes/trimestre/semestre errado.
function partesRef(ref) {
  if (ref) {
    const [a, m, d] = String(ref).slice(0, 10).split('-').map(Number);
    if (a && m) return { ano: a, mes: m - 1, dia: d || 1 };
  }
  const hoje = new Date();
  return { ano: hoje.getFullYear(), mes: hoje.getMonth(), dia: hoje.getDate() };
}

// Formata ano/mes(base 0)/dia como YYYY-MM-DD sem depender de fuso.
function fmtData(ano, mes, dia) {
  return `${ano}-${String(mes + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

// Ultimo dia do mes. Seguro porque so leio getDate() (nunca serializo p/ UTC).
function ultimoDiaDoMes(ano, mes) {
  return new Date(ano, mes + 1, 0).getDate();
}

function limitesPeriodo(intervalo, ref) {
  const { ano, mes } = partesRef(ref);
  let iMes, fMes;
  if (intervalo === 'mensal') { iMes = mes; fMes = mes; }
  else if (intervalo === 'trimestral') { const t = Math.floor(mes / 3); iMes = t * 3; fMes = t * 3 + 2; }
  else if (intervalo === 'semestral') { const s = mes < 6 ? 0 : 6; iMes = s; fMes = s + 5; }
  else if (intervalo === 'anual') { iMes = 0; fMes = 11; }
  else { return { inicio: '1970-01-01', fim: '2999-12-31' }; }
  return {
    inicio: fmtData(ano, iMes, 1),
    fim: fmtData(ano, fMes, ultimoDiaDoMes(ano, fMes)),
  };
}

function periodoRef(faixa, ref) {
  const { ano, mes } = partesRef(ref);
  if (faixa === 'mensal') return ano + '-' + String(mes + 1).padStart(2, '0');
  if (faixa === 'trimestral') return ano + '-T' + (Math.floor(mes / 3) + 1);
  if (faixa === 'semestral') return ano + '-S' + (mes < 6 ? 1 : 2);
  return String(ano);
}

// Janela do ranking. "mensal" = MES CORRENTE (dia 1 ate hoje), nunca pega dias do
// mes passado. Os demais sao janela MOVEL: trimestral = ultimos 3 meses ate hoje, etc.
// Nenhum deles passa de hoje (nada de datas no futuro).
const MESES_JANELA = { trimestral: 3, semestral: 6, anual: 12 };
function janelaMovel(intervalo, ref) {
  const { ano, mes, dia } = partesRef(ref); // por padrao = hoje (fuso local)
  const fim = fmtData(ano, mes, dia);
  if (intervalo === 'mensal') {
    // so o mes atual: do dia 1 ate hoje
    return { inicio: fmtData(ano, mes, 1), fim };
  }
  const meses = MESES_JANELA[intervalo];
  if (!meses) return { inicio: '1970-01-01', fim: '2999-12-31' }; // 'geral'
  // volta N meses; se o dia nao existir no mes alvo (ex.: 31), usa o ultimo dia dele
  const alvo = new Date(ano, mes - meses, 1);
  const ultimoAlvo = ultimoDiaDoMes(alvo.getFullYear(), alvo.getMonth());
  return {
    inicio: fmtData(alvo.getFullYear(), alvo.getMonth(), Math.min(dia, ultimoAlvo)),
    fim,
  };
}

// ===================== HANDLERS =====================
// Cada handler recebe ctx = { body, q, params, usuario } e retorna dados (vira JSON 200)
// ou chama falha(status, msg).

async function login({ body }) {
  const { login, senha } = body;
  const u = await get('SELECT * FROM usuarios WHERE login = $1', [login]);
  if (!u || u.senha !== senha) falha(401, 'Login ou senha invalidos');
  const token = novoToken();
  await run('INSERT INTO sessoes (token, usuario_id, criada_em) VALUES ($1,$2,$3)', [token, u.id, new Date().toISOString()]);
  return { token, usuario: { id: u.id, nome: u.nome, login: u.login, papel: u.papel } };
}

async function logout({ token }) {
  await run('DELETE FROM sessoes WHERE token = $1', [token]);
  return { ok: true };
}

async function me({ usuario }) { return usuario; }

async function tabelaPontos() {
  const tabela = await all('SELECT posicao, pontos FROM tabela_pontos ORDER BY posicao');
  return { tabela, bonus_presenca: await bonusPresenca() };
}

async function listUsuarios() {
  return all('SELECT id, nome, login, papel FROM usuarios ORDER BY nome');
}

async function criarUsuario({ body }) {
  const { nome, login, senha, papel } = body;
  if (!nome || !login || !senha) falha(400, 'Informe nome, login e senha');
  try {
    const r = await get('INSERT INTO usuarios (nome, login, senha, papel) VALUES ($1,$2,$3,$4) RETURNING id',
      [nome, login, senha, papel === 'admin' ? 'admin' : 'jogador']);
    return { id: r.id };
  } catch (e) {
    falha(400, 'Esse login ja existe');
  }
}

async function editarUsuario({ body, params }) {
  const id = Number(params.id);
  const { nome, login, papel, senha } = body;
  if (!nome || !login) falha(400, 'Informe nome e login');
  const alvo = await get('SELECT id FROM usuarios WHERE id = $1', [id]);
  if (!alvo) falha(404, 'Usuario nao encontrado');
  const novoPapel = papel === 'admin' ? 'admin' : 'jogador';
  try {
    // senha so e trocada se vier preenchida (em branco = mantem a atual)
    if (senha) {
      await run('UPDATE usuarios SET nome = $1, login = $2, papel = $3, senha = $4 WHERE id = $5',
        [nome, login, novoPapel, senha, id]);
    } else {
      await run('UPDATE usuarios SET nome = $1, login = $2, papel = $3 WHERE id = $4',
        [nome, login, novoPapel, id]);
    }
    return { ok: true };
  } catch (e) {
    falha(400, 'Esse login ja existe');
  }
}

async function removerUsuario({ params, usuario }) {
  const id = Number(params.id);
  if (id === usuario.id) falha(400, 'Voce nao pode excluir o proprio usuario');
  const alvo = await get('SELECT id FROM usuarios WHERE id = $1', [id]);
  if (!alvo) falha(404, 'Usuario nao encontrado');
  // Remove dependencias antes (as FKs nao tem ON DELETE CASCADE).
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM sessoes WHERE usuario_id = $1', [id]);
    await client.query('DELETE FROM presencas WHERE usuario_id = $1', [id]);
    await client.query('DELETE FROM resultados WHERE usuario_id = $1', [id]);
    await client.query('DELETE FROM escolhas_premio WHERE usuario_id = $1', [id]);
    await client.query('DELETE FROM premiacoes WHERE usuario_id = $1', [id]);
    await client.query('DELETE FROM usuarios WHERE id = $1', [id]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  return { ok: true };
}

async function criarNoite({ body }) {
  const { nome, data } = body;
  if (!nome || !data) falha(400, 'Informe nome e data da noite');
  return get(
    `INSERT INTO noites (nome, data, codigo_presenca, status, criada_em)
     VALUES ($1,$2,$3,'aberta',$4) RETURNING *`,
    [nome, data, gerarCodigo(), new Date().toISOString()]
  );
}

async function listNoites() {
  return all('SELECT * FROM noites ORDER BY data DESC, id DESC');
}

async function getNoite({ params }) {
  const noite = await get('SELECT * FROM noites WHERE id = $1', [params.id]);
  if (!noite) falha(404, 'Noite nao encontrada');
  const presentes = await all(
    `SELECT u.id, u.nome FROM presencas p JOIN usuarios u ON u.id = p.usuario_id
      WHERE p.noite_id = $1 ORDER BY p.confirmada_em`, [noite.id]);
  const resultados = await all(
    `SELECT r.usuario_id, u.nome, r.posicao, r.pontos_posicao, r.bonus_presenca, r.total
       FROM resultados r JOIN usuarios u ON u.id = r.usuario_id
      WHERE r.noite_id = $1 ORDER BY r.posicao`, [noite.id]);
  return { noite, presentes, resultados };
}

async function marcarPresenca({ body, usuario }) {
  const codigo = body.codigo;
  if (!codigo) falha(400, 'Informe o codigo');
  const noite = await get("SELECT * FROM noites WHERE codigo_presenca = $1 AND status = 'aberta'", [String(codigo)]);
  if (!noite) falha(404, 'Codigo invalido ou noite ja fechada');
  try {
    await run('INSERT INTO presencas (noite_id, usuario_id, confirmada_em) VALUES ($1,$2,$3)',
      [noite.id, usuario.id, new Date().toISOString()]);
  } catch (e) {
    falha(400, 'Voce ja marcou presenca nesta noite');
  }
  return { ok: true, noite: { id: noite.id, nome: noite.nome, data: noite.data } };
}

async function fecharNoite({ params, body }) {
  const noite = await get('SELECT * FROM noites WHERE id = $1', [params.id]);
  if (!noite) falha(404, 'Noite nao encontrada');
  if (noite.status === 'fechada') falha(400, 'Essa noite ja esta fechada');
  const ordem = body.ordem || [];
  if (!Array.isArray(ordem) || ordem.length === 0) falha(400, 'Envie a ordem dos presentes');

  const presentesRows = await all('SELECT usuario_id FROM presencas WHERE noite_id = $1', [noite.id]);
  const presentes = new Set(presentesRows.map((r) => r.usuario_id));
  for (const uid of ordem) if (!presentes.has(uid)) falha(400, 'A ordem contem alguem que nao estava presente');

  const bonus = await bonusPresenca();
  const tabelaRows = await all('SELECT posicao, pontos FROM tabela_pontos');
  const tabela = {};
  tabelaRows.forEach((t) => { tabela[t.posicao] = t.pontos; });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM resultados WHERE noite_id = $1', [noite.id]);
    for (let idx = 0; idx < ordem.length; idx++) {
      const posicao = idx + 1;
      const pts = tabela[posicao] || 0;
      await client.query(
        `INSERT INTO resultados (noite_id, usuario_id, posicao, pontos_posicao, bonus_presenca, total)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [noite.id, ordem[idx], posicao, pts, bonus, pts + bonus]);
    }
    await client.query("UPDATE noites SET status = 'fechada', fechada_em = $1 WHERE id = $2",
      [new Date().toISOString(), noite.id]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  return { ok: true };
}

async function ranking({ q }) {
  const intervalo = q.get('intervalo') || 'geral';
  const { inicio, fim } = janelaMovel(intervalo, q.get('ref'));
  const lista = await all(
    `SELECT u.id AS usuario_id, u.nome, COALESCE(t.pontos, 0) AS pontos
       FROM usuarios u
       LEFT JOIN (
         SELECT r.usuario_id, SUM(r.total) AS pontos
           FROM resultados r JOIN noites n ON n.id = r.noite_id
          WHERE n.status = 'fechada' AND n.data BETWEEN $1 AND $2
          GROUP BY r.usuario_id
       ) t ON t.usuario_id = u.id
      WHERE u.papel = 'jogador'
      ORDER BY pontos DESC, u.nome`, [inicio, fim]);
  lista.forEach((r) => { r.pontos = Number(r.pontos) || 0; });
  return { intervalo, inicio, fim, ranking: lista };
}

async function meuHistorico({ usuario }) {
  return all(
    `SELECT n.id AS noite_id, n.nome, n.data, n.status, r.posicao, r.total,
            CASE WHEN p.id IS NOT NULL THEN 1 ELSE 0 END AS presente
       FROM noites n
       LEFT JOIN presencas p ON p.noite_id = n.id AND p.usuario_id = $1
       LEFT JOIN resultados r ON r.noite_id = n.id AND r.usuario_id = $2
      ORDER BY n.data DESC, n.id DESC`, [usuario.id, usuario.id]);
}

async function listPremios() {
  return all(
    `SELECT p.id, p.nome, p.descricao, p.valor, p.faixa, p.ativo, u.nome AS criador
       FROM premios p LEFT JOIN usuarios u ON u.id = p.criado_por
      WHERE p.ativo = 1 ORDER BY p.faixa, p.nome`);
}

async function criarPremio({ body, usuario }) {
  const { nome, descricao, valor, faixa } = body;
  if (!nome) falha(400, 'Informe o nome do premio');
  const fx = FAIXAS.includes(faixa) ? faixa : 'mensal';
  const r = await get('INSERT INTO premios (nome, descricao, valor, faixa, criado_por) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [nome, descricao || '', Number(valor) || 0, fx, usuario.id]);
  return { id: r.id };
}

async function editarPremio({ params, body }) {
  const p = await get('SELECT * FROM premios WHERE id = $1', [params.id]);
  if (!p) falha(404, 'Premio nao encontrado');
  const { nome, descricao, valor, ativo, faixa } = body;
  await run('UPDATE premios SET nome=$1, descricao=$2, valor=$3, faixa=$4, ativo=$5 WHERE id=$6', [
    nome != null ? nome : p.nome,
    descricao != null ? descricao : p.descricao,
    valor != null ? Number(valor) : p.valor,
    FAIXAS.includes(faixa) ? faixa : p.faixa,
    ativo != null ? (ativo ? 1 : 0) : p.ativo,
    p.id,
  ]);
  return { ok: true };
}

async function getEscolhas({ usuario }) {
  const rows = await all('SELECT premio_id FROM escolhas_premio WHERE usuario_id = $1', [usuario.id]);
  return rows.map((r) => r.premio_id);
}

async function putEscolhas({ body, usuario }) {
  const premioIds = body.premioIds || [];
  if (!Array.isArray(premioIds)) falha(400, 'Envie premioIds');
  const unicos = [...new Set(premioIds.map(Number))];
  if (unicos.length < 2 || unicos.length > 5) falha(400, 'Escolha no minimo 2 e no maximo 5 premios');
  const validosRows = await all('SELECT id FROM premios WHERE ativo = 1');
  const validos = new Set(validosRows.map((r) => r.id));
  for (const id of unicos) if (!validos.has(id)) falha(400, 'Premio invalido na lista');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM escolhas_premio WHERE usuario_id = $1', [usuario.id]);
    for (const id of unicos) {
      await client.query('INSERT INTO escolhas_premio (usuario_id, premio_id) VALUES ($1,$2)', [usuario.id, id]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  return { ok: true };
}

async function mural() {
  const linhas = await all(
    `SELECT u.nome AS usuario, p.nome AS premio, p.valor, p.faixa
       FROM escolhas_premio e
       JOIN usuarios u ON u.id = e.usuario_id
       JOIN premios p ON p.id = e.premio_id
      WHERE u.papel = 'jogador' ORDER BY u.nome, p.nome`);
  const mapa = {};
  for (const l of linhas) {
    if (!mapa[l.usuario]) mapa[l.usuario] = [];
    mapa[l.usuario].push({ premio: l.premio, valor: l.valor, faixa: l.faixa });
  }
  return mapa;
}

async function getOrcamentos() {
  return all('SELECT intervalo, valor FROM orcamentos ORDER BY intervalo');
}

async function putOrcamentos({ body }) {
  const { intervalo, valor } = body;
  if (!FAIXAS.includes(intervalo)) falha(400, 'Intervalo invalido');
  await run(
    `INSERT INTO orcamentos (intervalo, valor) VALUES ($1,$2)
     ON CONFLICT (intervalo) DO UPDATE SET valor = EXCLUDED.valor`,
    [intervalo, Number(valor) || 0]);
  return { ok: true };
}

async function premiacaoContexto({ q }) {
  const faixa = FAIXAS.includes(q.get('faixa')) ? q.get('faixa') : 'mensal';
  const ref = q.get('ref');
  const { inicio, fim } = limitesPeriodo(faixa, ref);
  const pref = periodoRef(faixa, ref);
  const orcRow = await get('SELECT valor FROM orcamentos WHERE intervalo = $1', [faixa]);
  const orcamento = orcRow ? Number(orcRow.valor) : 0;

  const ranking = await all(
    `SELECT u.id AS usuario_id, u.nome, COALESCE(t.pontos, 0) AS pontos
       FROM usuarios u
       LEFT JOIN (
         SELECT r.usuario_id, SUM(r.total) AS pontos
           FROM resultados r JOIN noites n ON n.id = r.noite_id
          WHERE n.status = 'fechada' AND n.data BETWEEN $1 AND $2
          GROUP BY r.usuario_id
       ) t ON t.usuario_id = u.id
      WHERE u.papel = 'jogador' ORDER BY pontos DESC, u.nome`, [inicio, fim]);
  ranking.forEach((r) => { r.pontos = Number(r.pontos) || 0; });

  const escolhas = await all(
    `SELECT e.usuario_id, p.id AS premio_id, p.nome, p.valor
       FROM escolhas_premio e JOIN premios p ON p.id = e.premio_id
      WHERE p.faixa = $1 AND p.ativo = 1`, [faixa]);
  const opcoesPor = {};
  escolhas.forEach((x) => { (opcoesPor[x.usuario_id] = opcoesPor[x.usuario_id] || []).push({ premio_id: x.premio_id, nome: x.nome, valor: x.valor }); });
  ranking.forEach((r) => { r.opcoes = opcoesPor[r.usuario_id] || []; });

  const premiados = await all(
    `SELECT pr.id, pr.usuario_id, u.nome, pr.premio_id, p.nome AS premio_nome, pr.valor
       FROM premiacoes pr JOIN usuarios u ON u.id = pr.usuario_id JOIN premios p ON p.id = pr.premio_id
      WHERE pr.faixa = $1 AND pr.periodo_ref = $2`, [faixa, pref]);
  const totalPremiado = premiados.reduce((s, x) => s + Number(x.valor || 0), 0);

  return { faixa, periodo_ref: pref, inicio, fim, orcamento, total_premiado: totalPremiado, restante: orcamento - totalPremiado, ranking, premiados };
}

async function premiar({ body, usuario }) {
  const { faixa, periodo_ref, usuario_id, premio_id } = body;
  if (!FAIXAS.includes(faixa) || !periodo_ref || !usuario_id || !premio_id) falha(400, 'Dados incompletos');
  const premio = await get('SELECT * FROM premios WHERE id = $1 AND ativo = 1', [premio_id]);
  if (!premio) falha(404, 'Premio nao encontrado');
  if (premio.faixa !== faixa) falha(400, 'O premio nao e dessa faixa');
  const naLista = await get('SELECT 1 FROM escolhas_premio WHERE usuario_id = $1 AND premio_id = $2', [usuario_id, premio_id]);
  if (!naLista) falha(400, 'Esse premio nao esta na lista escolhida pelo ganhador');
  await run(
    `INSERT INTO premiacoes (faixa, periodo_ref, usuario_id, premio_id, valor, premiado_por, data)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (faixa, periodo_ref, usuario_id)
     DO UPDATE SET premio_id = EXCLUDED.premio_id, valor = EXCLUDED.valor, premiado_por = EXCLUDED.premiado_por, data = EXCLUDED.data`,
    [faixa, periodo_ref, usuario_id, premio_id, premio.valor, usuario.id, new Date().toISOString()]);
  return { ok: true };
}

async function removerPremiacao({ params }) {
  await run('DELETE FROM premiacoes WHERE id = $1', [params.id]);
  return { ok: true };
}

async function listPremiacoes() {
  return all(
    `SELECT pr.id, pr.faixa, pr.periodo_ref, u.nome AS ganhador, p.nome AS premio, pr.valor, pr.data
       FROM premiacoes pr JOIN usuarios u ON u.id = pr.usuario_id JOIN premios p ON p.id = pr.premio_id
      ORDER BY pr.data DESC`);
}

// ===================== ROTEADOR =====================
// [metodo, regex do caminho (sem o /api), precisa login?, precisa admin?, handler]
const ROTAS = [
  ['POST', /^\/login$/, false, false, login],
  ['POST', /^\/logout$/, true, false, logout],
  ['GET', /^\/me$/, true, false, me],
  ['GET', /^\/tabela-pontos$/, true, false, tabelaPontos],
  ['GET', /^\/usuarios$/, true, true, listUsuarios],
  ['POST', /^\/usuarios$/, true, true, criarUsuario],
  ['PUT', /^\/usuarios\/(\d+)$/, true, true, editarUsuario],
  ['DELETE', /^\/usuarios\/(\d+)$/, true, true, removerUsuario],
  ['POST', /^\/noites$/, true, true, criarNoite],
  ['GET', /^\/noites$/, true, false, listNoites],
  ['GET', /^\/noites\/(\d+)$/, true, false, getNoite],
  ['POST', /^\/noites\/(\d+)\/fechar$/, true, true, fecharNoite],
  ['POST', /^\/presenca$/, true, false, marcarPresenca],
  ['GET', /^\/ranking$/, true, false, ranking],
  ['GET', /^\/meu-historico$/, true, false, meuHistorico],
  ['GET', /^\/premios$/, true, false, listPremios],
  ['POST', /^\/premios$/, true, false, criarPremio],
  ['PUT', /^\/premios\/(\d+)$/, true, true, editarPremio],
  ['GET', /^\/minhas-escolhas$/, true, false, getEscolhas],
  ['PUT', /^\/minhas-escolhas$/, true, false, putEscolhas],
  ['GET', /^\/mural-escolhas$/, true, false, mural],
  ['GET', /^\/orcamentos$/, true, false, getOrcamentos],
  ['PUT', /^\/orcamentos$/, true, true, putOrcamentos],
  ['GET', /^\/premiacao\/contexto$/, true, true, premiacaoContexto],
  ['POST', /^\/premiacoes$/, true, true, premiar],
  ['DELETE', /^\/premiacoes\/(\d+)$/, true, true, removerPremiacao],
  ['GET', /^\/premiacoes$/, true, false, listPremiacoes],
];

export default async (req) => {
  const url = new URL(req.url);
  const caminho = url.pathname.replace(/^\/api/, '') || '/';
  const metodo = req.method;

  if (metodo === 'OPTIONS') return new Response(null, { status: 204 });

  const rota = ROTAS.find(([m, p]) => m === metodo && p.test(caminho));
  if (!rota) return ok({ erro: 'Rota nao encontrada' }, 404);
  const [, regex, precisaLogin, precisaAdmin, handler] = rota;

  try {
    // Corpo (so em POST/PUT)
    let body = {};
    if (metodo === 'POST' || metodo === 'PUT') {
      try { body = await req.json(); } catch { body = {}; }
    }

    // Autenticacao via Bearer + tabela sessoes
    let usuario = null;
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '') || null;
    if (precisaLogin) {
      if (!token) falha(401, 'Nao autenticado');
      usuario = await get(
        `SELECT u.id, u.nome, u.login, u.papel
           FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
          WHERE s.token = $1`, [token]);
      if (!usuario) falha(401, 'Sessao invalida');
      if (precisaAdmin && usuario.papel !== 'admin') falha(403, 'Apenas o admin pode fazer isso');
    }

    // Parametros do caminho (ex: id)
    const m = regex.exec(caminho);
    const params = { id: m && m[1] ? m[1] : undefined };

    const resultado = await handler({ body, q: url.searchParams, params, usuario, token });
    return ok(resultado);
  } catch (e) {
    if (e instanceof HttpError) return ok({ erro: e.erro }, e.status);
    console.error(e);
    return ok({ erro: 'Erro interno no servidor' }, 500);
  }
};

// A Netlify roteia /api/* direto pra essa function (sem precisar de redirect).
export const config = { path: '/api/*' };