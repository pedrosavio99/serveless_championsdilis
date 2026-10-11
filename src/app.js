// src/app.js - logica do front + camada de UX (toasts, modais, skeletons, loading)
// A LOGICA e as chamadas de API sao identicas ao original. O que mudou:
//  - alert()/confirm() viraram toasts e modais acessiveis
//  - cada view mostra skeleton enquanto carrega
//  - botoes de acao ficam com spinner e desabilitados durante a requisicao
//  - empty states, formatacao de moeda (BRL) e foco/aria/reduced-motion
import './styles.css';

/* Realces visuais herdados: wrapper rolavel em tabelas + aba ativa. */
(function () {
  var alvo = document.getElementById('conteudo');
  function envolverTabelas() {
    alvo.querySelectorAll('table').forEach(function (t) {
      if (!t.parentElement.classList.contains('table-wrap')) {
        var w = document.createElement('div');
        w.className = 'table-wrap';
        t.parentNode.insertBefore(w, t);
        w.appendChild(t);
      }
    });
  }
  if (alvo) {
    new MutationObserver(envolverTabelas).observe(alvo, { childList: true, subtree: true });
    envolverTabelas();
  }
  var nav = document.getElementById('navTabs');
  if (nav) {
    nav.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      nav.querySelectorAll('button').forEach(function (x) { x.classList.remove('ativa'); });
      b.classList.add('ativa');
    });
    new MutationObserver(function () {
      if (!nav.querySelector('button.ativa')) {
        var first = nav.querySelector('button');
        if (first) first.classList.add('ativa');
      }
    }).observe(nav, { childList: true });
  }
})();

// ===================== ESTADO + API =====================
const estado = {
  token: localStorage.getItem('cd_token') || null,
  usuario: null,
  tabelaPontos: [],
  bonusPresenca: 0,
  intervaloRanking: 'mensal',
  rankingFiltro: 'trimestre_1',
  rankingMesSelecionado: null,
};

async function api(caminho, metodo = 'GET', corpo) {
  const opts = { method: metodo, headers: {} };
  if (estado.token) opts.headers['Authorization'] = 'Bearer ' + estado.token;
  if (corpo !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(corpo);
  }
  const res = await fetch('/api' + caminho, opts);
  let dados = {};
  try { dados = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(dados.erro || ('Erro ' + res.status));
  return dados;
}

const $ = (sel) => document.querySelector(sel);
const conteudo = () => document.getElementById('conteudo');
const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ===================== FORMATAÇÃO & MÁSCARAS DE DATA =====================
const NOMES_MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

function fmtDataBR(str) {
  if (!str) return '-';
  const s = String(str).slice(0, 10);
  const p = s.split('-');
  if (p.length === 3 && p[0].length === 4) {
    return `${p[2]}/${p[1]}/${p[0]}`;
  }
  return esc(str);
}

function fmtPeriodoBR(inicio, fim) {
  if (!inicio && !fim) return '';
  return `${fmtDataBR(inicio)} a ${fmtDataBR(fim)}`;
}

function fmtMesAnoBR(str) {
  if (!str) return '';
  const s = String(str).slice(0, 7);
  const [a, m] = s.split('-').map(Number);
  if (a && m && m >= 1 && m <= 12) {
    return `${NOMES_MESES[m - 1]}/${a}`;
  }
  return esc(str);
}

function fmtPeriodoRefBR(faixa, pref) {
  if (!pref) return '-';
  if (faixa === 'mensal') {
    return fmtMesAnoBR(pref);
  }
  if (faixa === 'trimestral') {
    const m = String(pref).match(/(\d{4})?-?T(\d+)/i);
    if (m) return `${m[2]}º Trimestre` + (m[1] ? `/${m[1]}` : '');
  }
  if (faixa === 'semestral') {
    const m = String(pref).match(/(\d{4})?-?S(\d+)/i);
    if (m) return `${m[2]}º Semestre` + (m[1] ? `/${m[1]}` : '');
  }
  if (faixa === 'anual') {
    return `Temporada ${esc(pref)}`;
  }
  return esc(pref);
}

// Data de hoje no fuso LOCAL (YYYY-MM-DD).
const hojeLocalISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ===================== TOOLKIT DE UX =====================
const ICON = {
  ok: '<svg class="ico" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 10.5l4 4 8-9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  err: '<svg class="ico" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l8 8M14 6l-8 8" stroke-linecap="round"/></svg>',
  info: '<svg class="ico" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="7.5"/><path d="M10 9.2v4M10 6.4h.01" stroke-linecap="round"/></svg>',
  vazio: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 8l9-5 9 5-9 5-9-5z"/><path d="M3 8v8l9 5 9-5V8" stroke-linejoin="round"/></svg>',
};

function toast(msg, tipo = 'info', ms = 3600) {
  let cont = document.getElementById('toasts');
  if (!cont) {
    cont = document.createElement('div');
    cont.id = 'toasts';
    cont.setAttribute('aria-live', 'polite');
    document.body.appendChild(cont);
  }
  const el = document.createElement('div');
  el.className = 'toast ' + tipo;
  el.setAttribute('role', tipo === 'err' ? 'alert' : 'status');
  el.innerHTML = (ICON[tipo] || ICON.info) + '<span>' + esc(msg) + '</span>';
  const fechar = () => { el.classList.add('saindo'); setTimeout(() => el.remove(), 200); };
  el.addEventListener('click', fechar);
  cont.appendChild(el);
  setTimeout(fechar, ms);
}

// Modal de confirmacao acessivel (foco, Esc, trap, clique no fundo). Retorna Promise<boolean>.
function confirmar({ titulo, mensagem, confirmar = 'Confirmar', cancelar = 'Cancelar', perigo = false }) {
  return new Promise((resolve) => {
    const focoAnterior = document.activeElement;
    const back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mTit">' +
      '<h3 id="mTit">' + esc(titulo) + '</h3>' +
      (mensagem ? '<p>' + esc(mensagem) + '</p>' : '') +
      '<div class="modal-acoes">' +
      '<button class="btn-ghost" data-cancelar>' + esc(cancelar) + '</button>' +
      '<button class="' + (perigo ? 'btn-perigo' : '') + '" data-confirmar>' + esc(confirmar) + '</button>' +
      '</div></div>';
    document.body.appendChild(back);
    const btnC = back.querySelector('[data-confirmar]');
    const btnX = back.querySelector('[data-cancelar]');
    btnC.focus();
    const finalizar = (val) => {
      document.removeEventListener('keydown', onKey);
      back.remove();
      if (focoAnterior && focoAnterior.focus) focoAnterior.focus();
      resolve(val);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') finalizar(false);
      if (e.key === 'Tab') {
        const f = [btnX, btnC];
        const i = f.indexOf(document.activeElement);
        e.preventDefault();
        const ni = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i >= f.length - 1 ? 0 : i + 1);
        f[ni].focus();
      }
    };
    document.addEventListener('keydown', onKey);
    back.addEventListener('mousedown', (e) => { if (e.target === back) finalizar(false); });
    btnC.addEventListener('click', () => finalizar(true));
    btnX.addEventListener('click', () => finalizar(false));
  });
}

// Coloca um botao em estado "carregando" enquanto fn roda. Evita duplo clique.
function comLoading(botao, fn) {
  return async function (ev) {
    if (!botao || botao.getAttribute('aria-busy') === 'true') return;
    const html = botao.innerHTML;
    const w = botao.offsetWidth;
    botao.setAttribute('aria-busy', 'true');
    botao.disabled = true;
    botao.style.minWidth = w + 'px';
    botao.innerHTML = '<span class="spinner" role="status" aria-label="Carregando"></span>';
    try {
      return await fn(ev);
    } finally {
      if (botao.isConnected) {
        botao.removeAttribute('aria-busy');
        botao.disabled = false;
        botao.style.minWidth = '';
        botao.innerHTML = html;
      }
    }
  };
}
// Roda uma acao com loading uma unica vez (para fluxos confirmar -> agir).
const exec = (botao, fn) => comLoading(botao, fn)();

// Skeletons
function skTabela(cols = 4, linhas = 5) {
  let h = '<div class="table-wrap"><table><thead><tr>';
  for (let c = 0; c < cols; c++) h += '<th><div class="sk sk-linha" style="width:60%"></div></th>';
  h += '</tr></thead><tbody>';
  for (let r = 0; r < linhas; r++) {
    h += '<tr>';
    for (let c = 0; c < cols; c++) h += '<td><div class="sk sk-linha"></div></td>';
    h += '</tr>';
  }
  return h + '</tbody></table></div>';
}
function skSecao({ cols = 4, linhas = 5 } = {}) {
  return '<section><div class="sk sk-titulo"></div>' + skTabela(cols, linhas) + '</section>';
}
function renderSkeleton(secoes = [{}]) {
  conteudo().innerHTML = secoes.map(skSecao).join('');
}

function vazio(titulo, dica) {
  return '<div class="vazio">' + ICON.vazio +
    '<strong>' + esc(titulo) + '</strong>' +
    (dica ? '<small>' + esc(dica) + '</small>' : '') + '</div>';
}
function estadoErro(msg) {
  return '<section><div class="vazio erro">' + ICON.err +
    '<strong>Não foi possível carregar</strong><small>' + esc(msg) + '</small></div></section>';
}

// ===================== LOGIN =====================
const btnEntrar = document.getElementById('btnEntrar');
btnEntrar.addEventListener('click', comLoading(btnEntrar, entrar));
document.getElementById('senha').addEventListener('keydown', (e) => { if (e.key === 'Enter') btnEntrar.click(); });
document.getElementById('login').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#senha').focus(); });
document.getElementById('btnSair').addEventListener('click', sair);

async function entrar() {
  $('#msgLogin').textContent = '';
  $('#msgLogin').className = 'msg';
  try {
    const r = await api('/login', 'POST', { login: $('#login').value.trim(), senha: $('#senha').value });
    estado.token = r.token;
    estado.usuario = r.usuario;
    localStorage.setItem('cd_token', r.token);
    await iniciarApp();
  } catch (e) {
    $('#msgLogin').className = 'msg is-err';
    $('#msgLogin').textContent = e.message;
  }
}

function sair() {
  api('/logout', 'POST').catch(() => {});
  estado.token = null; estado.usuario = null;
  localStorage.removeItem('cd_token');
  document.getElementById('navTabs').classList.add('hidden');
  document.getElementById('btnSair').classList.add('hidden');
  document.getElementById('quem').textContent = '';
  document.getElementById('telaLogin').classList.remove('hidden');
  conteudo().innerHTML = '';
  $('#login').value = ''; $('#senha').value = '';
}

async function iniciarApp() {
  document.getElementById('telaLogin').classList.add('hidden');
  document.getElementById('btnSair').classList.remove('hidden');
  document.getElementById('quem').textContent = estado.usuario.nome + ' · ' + estado.usuario.papel;
  try {
    const tp = await api('/tabela-pontos');
    estado.tabelaPontos = tp.tabela;
    estado.bonusPresenca = tp.bonus_presenca;
  } catch (e) {}
  montarNav();
}

function abas() {
  if (estado.usuario.papel === 'admin') {
    return [['noites', 'Noites'], ['usuarios', 'Usuarios'], ['premios', 'Premios'], ['orcamento', 'Orcamento'], ['premiacao', 'Premiacao'], ['ranking', 'Ranking']];
  }
  return [['presenca', 'Marcar presenca'], ['minhas', 'Minhas noites'], ['ranking', 'Ranking'], ['premios', 'Premios'], ['premiados', 'Premiados']];
}

function montarNav() {
  const nav = document.getElementById('navTabs');
  nav.classList.remove('hidden');
  const lista = abas();
  nav.innerHTML = lista.map(([k, rotulo]) => '<button data-aba="' + k + '">' + rotulo + '</button>').join('');
  nav.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => abrirAba(b.dataset.aba)));
  abrirAba(lista[0][0]);
}

function abrirAba(aba) {
  const fn = {
    noites: viewNoites, usuarios: viewUsuarios, premios: viewPremios,
    orcamento: viewOrcamento, ranking: viewRanking, presenca: viewPresenca, minhas: viewMinhas,
    premiacao: viewPremiacao, premiados: viewPremiados,
  }[aba];
  if (!fn) return;
  Promise.resolve(fn()).catch((e) => { conteudo().innerHTML = estadoErro(e.message); });
}

function pontosPreview(posicao) {
  const linha = estado.tabelaPontos.find((t) => t.posicao === posicao);
  return (linha ? linha.pontos : 0) + estado.bonusPresenca;
}

// ===================== NOITES (admin) =====================
async function viewNoites() {
  renderSkeleton([{ cols: 3, linhas: 2 }, { cols: 5, linhas: 4 }]);
  const noites = await api('/noites');
  conteudo().innerHTML =
    '<section><h2>Criar noite</h2>' +
    '<div class="row">' +
    '<div><label>Nome</label><input id="nNome" placeholder="Sao Joao - Campina Grande"></div>' +
    '<div><label>Data (DD/MM/AAAA)</label><input id="nData" type="date"></div>' +
    '<button id="btnCriarNoite">Criar noite</button></div>' +
    '<div class="msg" id="msgNoite"></div></section>' +
    '<section><h2>Noites</h2>' +
    (noites.length === 0 ? vazio('Nenhuma noite ainda', 'Crie a primeira noite no formulário acima.') :
      '<table><thead><tr><th>Data</th><th>Nome</th><th>Status</th><th>Codigo</th><th></th></tr></thead><tbody>' +
      noites.map((n) =>
        '<tr><td><strong>' + fmtDataBR(n.data) + '</strong></td><td>' + esc(n.nome) + '</td>' +
        '<td><span class="pill">' + n.status + '</span></td>' +
        '<td>' + (n.status === 'aberta' ? esc(n.codigo_presenca) : '-') + '</td>' +
        '<td><button data-noite="' + n.id + '">abrir</button></td></tr>'
      ).join('') +
      '</tbody></table>') +
    '<div id="detalheNoite"></div></section>';

  $('#nData').value = hojeLocalISO();
  const btnCriar = $('#btnCriarNoite');
  btnCriar.addEventListener('click', comLoading(btnCriar, async () => {
    const nome = $('#nNome').value.trim();
    const data = $('#nData').value;
    if (!nome || !data) { $('#msgNoite').className = 'msg is-err'; $('#msgNoite').textContent = 'Informe nome e data da noite.'; return; }
    try {
      await api('/noites', 'POST', { nome, data });
      toast('Noite criada.', 'ok');
      viewNoites();
    } catch (e) { $('#msgNoite').className = 'msg is-err'; $('#msgNoite').textContent = e.message; }
  }));
  conteudo().querySelectorAll('button[data-noite]').forEach((b) =>
    b.addEventListener('click', comLoading(b, () => detalheNoite(Number(b.dataset.noite)))));
}

async function detalheNoite(id) {
  const alvo = $('#detalheNoite');
  alvo.innerHTML = '<div class="sk sk-titulo" style="margin-top:16px"></div>' + skTabela(5, 3);
  const { noite, presentes, resultados } = await api('/noites/' + id);

  if (noite.status === 'fechada') {
    alvo.innerHTML =
      '<h2 style="margin-top:16px">' + esc(noite.nome) + ' (fechada)</h2>' +
      '<table><thead><tr><th>Pos</th><th>Jogador</th><th>Colocacao</th><th>Presenca</th><th>Total</th></tr></thead><tbody>' +
      resultados.map((r) =>
        '<tr><td>' + r.posicao + 'o</td><td>' + esc(r.nome) + '</td><td>' + r.pontos_posicao + '</td><td>' + r.bonus_presenca + '</td><td>' + r.total + '</td></tr>'
      ).join('') + '</tbody></table>';
    return;
  }

  let ordem = presentes.slice();
  function render() {
    alvo.innerHTML =
      '<h2 style="margin-top:16px">' + esc(noite.nome) + ' (aberta)</h2>' +
      '<p>Codigo de presenca: <span class="codigo">' + esc(noite.codigo_presenca) + '</span> ' +
      '<button id="btnRecarregar">atualizar presentes</button></p>' +
      '<p><small>' + presentes.length + ' presente(s). Arraste para ordenar (1o lugar no topo) ou use os botoes. ' +
      'Ao fechar, o sistema aplica a tabela de pontos + ' + estado.bonusPresenca + ' de presenca.</small></p>' +
      '<div id="listaOrdem"></div>' +
      '<div class="row" style="margin-top:10px"><button id="btnFechar"' + (ordem.length === 0 ? ' disabled' : '') + '>Fechar noite e lancar pontuacao</button></div>' +
      '<div class="msg" id="msgFechar"></div>';

    const lista = $('#listaOrdem');
    lista.innerHTML = ordem.length === 0 ? vazio('Ninguém marcou presença ainda', 'Compartilhe o código acima com os presentes.') :
      ordem.map((u, i) =>
        '<div class="rank-li" draggable="true" data-i="' + i + '">' +
        '<span>' + (i + 1) + 'o &nbsp; <strong>' + esc(u.nome) + '</strong> &nbsp; <small>(' + pontosPreview(i + 1) + ' pts)</small></span>' +
        '<span><button data-up="' + i + '"' + (i === 0 ? ' disabled' : '') + '>&#8593;</button> ' +
        '<button data-down="' + i + '"' + (i === ordem.length - 1 ? ' disabled' : '') + '>&#8595;</button></span></div>'
      ).join('');

    lista.querySelectorAll('button[data-up]').forEach((b) => b.addEventListener('click', () => mover(Number(b.dataset.up), -1)));
    lista.querySelectorAll('button[data-down]').forEach((b) => b.addEventListener('click', () => mover(Number(b.dataset.down), +1)));

    let arrastando = null;
    lista.querySelectorAll('.rank-li').forEach((el) => {
      el.addEventListener('dragstart', () => { arrastando = Number(el.dataset.i); });
      el.addEventListener('dragover', (e) => e.preventDefault());
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        const destino = Number(el.dataset.i);
        if (arrastando === null || arrastando === destino) return;
        const item = ordem.splice(arrastando, 1)[0];
        ordem.splice(destino, 0, item);
        render();
      });
    });

    const btnR = $('#btnRecarregar');
    btnR.addEventListener('click', comLoading(btnR, () => detalheNoite(id)));
    const btnF = $('#btnFechar');
    if (btnF) btnF.addEventListener('click', async () => {
      const ok = await confirmar({
        titulo: 'Fechar a noite?',
        mensagem: 'Os pontos ficam travados depois disso e a noite entra no ranking.',
        confirmar: 'Fechar noite', perigo: true,
      });
      if (!ok) return;
      await exec(btnF, async () => {
        try {
          await api('/noites/' + id + '/fechar', 'POST', { ordem: ordem.map((u) => u.id) });
          toast('Noite fechada e pontuação lançada.', 'ok');
          viewNoites();
        } catch (e) { $('#msgFechar').className = 'msg is-err'; $('#msgFechar').textContent = e.message; }
      });
    });
  }
  function mover(i, d) {
    const j = i + d;
    if (j < 0 || j >= ordem.length) return;
    const t = ordem[i]; ordem[i] = ordem[j]; ordem[j] = t;
    render();
  }
  render();
}

// ===================== USUARIOS (admin) =====================
// Modal de visualizar/editar usuario (nome, login, papel e senha opcional).
function modalEditarUsuario(u) {
  const focoAnterior = document.activeElement;
  const back = document.createElement('div');
  back.className = 'modal-backdrop';
  back.innerHTML =
    '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="euTit">' +
    '<h3 id="euTit">Editar usuário</h3>' +
    '<div style="display:grid;gap:12px;margin-bottom:4px">' +
    '<div><label>Nome</label><input id="euNome"></div>' +
    '<div><label>Login</label><input id="euLogin"></div>' +
    '<div><label>Papel</label><select id="euPapel"><option value="jogador">jogador</option><option value="admin">admin</option></select></div>' +
    '<div><label>Nova senha</label><input id="euSenha" type="password" placeholder="Deixe em branco para manter"></div>' +
    '</div>' +
    '<div class="msg" id="euMsg"></div>' +
    '<div class="modal-acoes">' +
    '<button class="btn-ghost" data-cancelar>Cancelar</button>' +
    '<button data-salvar>Salvar</button>' +
    '</div></div>';
  document.body.appendChild(back);
  back.querySelector('#euNome').value = u.nome;
  back.querySelector('#euLogin').value = u.login;
  back.querySelector('#euPapel').value = u.papel === 'admin' ? 'admin' : 'jogador';

  const btnSalvar = back.querySelector('[data-salvar]');
  const btnCancelar = back.querySelector('[data-cancelar]');
  const fechar = () => {
    document.removeEventListener('keydown', onKey);
    back.remove();
    if (focoAnterior && focoAnterior.focus) focoAnterior.focus();
  };
  const onKey = (e) => { if (e.key === 'Escape') fechar(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('mousedown', (e) => { if (e.target === back) fechar(); });
  btnCancelar.addEventListener('click', fechar);
  back.querySelector('#euNome').focus();

  btnSalvar.addEventListener('click', comLoading(btnSalvar, async () => {
    const nome = back.querySelector('#euNome').value.trim();
    const login = back.querySelector('#euLogin').value.trim();
    const papel = back.querySelector('#euPapel').value;
    const senha = back.querySelector('#euSenha').value;
    const m = back.querySelector('#euMsg');
    if (!nome || !login) { m.className = 'msg is-err'; m.textContent = 'Informe nome e login'; return; }
    try {
      await api('/usuarios/' + u.id, 'PUT', { nome, login, papel, senha });
      fechar();
      toast('Usuário atualizado.', 'ok');
      viewUsuarios();
    } catch (e) {
      m.className = 'msg is-err';
      m.textContent = e.message;
    }
  }));
}

async function viewUsuarios() {
  renderSkeleton([{ cols: 4, linhas: 2 }, { cols: 4, linhas: 6 }]);
  const us = await api('/usuarios');
  conteudo().innerHTML =
    '<section><h2>Cadastrar usuario</h2><div class="row">' +
    '<div><label>Nome</label><input id="uNome"></div>' +
    '<div><label>Login</label><input id="uLogin"></div>' +
    '<div><label>Senha</label><input id="uSenha"></div>' +
    '<div><label>Papel</label><select id="uPapel"><option value="jogador">jogador</option><option value="admin">admin</option></select></div>' +
    '<button id="btnCriarUsuario">Cadastrar</button></div><div class="msg" id="msgUsuario"></div></section>' +
    '<section><h2>Usuarios</h2><table><thead><tr><th>Nome</th><th>Login</th><th>Papel</th><th>Ações</th></tr></thead><tbody>' +
    us.map((u) => '<tr><td>' + esc(u.nome) + '</td><td>' + esc(u.login) + '</td><td>' + esc(u.papel) + '</td>' +
      '<td style="white-space:nowrap">' +
      '<button data-editar="' + u.id + '">Editar</button> ' +
      '<button data-excluir="' + u.id + '" style="color:var(--danger);border-color:#f3c6c2">Excluir</button>' +
      '</td></tr>').join('') +
    '</tbody></table></section>';
  const btn = $('#btnCriarUsuario');
  btn.addEventListener('click', comLoading(btn, async () => {
    try {
      await api('/usuarios', 'POST', { nome: $('#uNome').value.trim(), login: $('#uLogin').value.trim(), senha: $('#uSenha').value, papel: $('#uPapel').value });
      toast('Usuário cadastrado.', 'ok');
      viewUsuarios();
    } catch (e) { $('#msgUsuario').className = 'msg is-err'; $('#msgUsuario').textContent = e.message; }
  }));

  // Acoes da tabela: editar e excluir
  conteudo().querySelectorAll('[data-editar]').forEach((b) => {
    b.addEventListener('click', () => {
      const u = us.find((x) => String(x.id) === b.dataset.editar);
      if (u) modalEditarUsuario(u);
    });
  });
  conteudo().querySelectorAll('[data-excluir]').forEach((b) => {
    b.addEventListener('click', async () => {
      const u = us.find((x) => String(x.id) === b.dataset.excluir);
      if (!u) return;
      const sim = await confirmar({
        titulo: 'Excluir usuário',
        mensagem: 'Excluir "' + u.nome + '"? Isso remove também presenças, resultados e prêmios ligados a ele. Não dá pra desfazer.',
        confirmar: 'Excluir', perigo: true,
      });
      if (!sim) return;
      await exec(b, async () => {
        try {
          await api('/usuarios/' + u.id, 'DELETE');
          toast('Usuário excluído.', 'ok');
          viewUsuarios();
        } catch (e) { toast(e.message, 'err'); }
      });
    });
  });
}

// ===================== PREMIOS (admin e jogador) =====================
const FAIXAS = ['mensal', 'trimestral', 'semestral', 'anual'];

function muralHtml(mural) {
  const usuarios = Object.keys(mural);
  return '<section><h2>Mural de escolhas (transparencia)</h2>' +
    (usuarios.length === 0 ? vazio('Ninguém escolheu prêmios ainda', 'As escolhas dos jogadores aparecem aqui.') :
      '<table><thead><tr><th>Jogador</th><th>Premios pedidos</th></tr></thead><tbody>' +
      usuarios.map((u) => '<tr><td>' + esc(u) + '</td><td>' +
        mural[u].map((x) => esc(x.premio) + ' (' + esc(x.faixa) + ')').join(', ') + '</td></tr>').join('') +
      '</tbody></table>') + '</section>';
}

function formCriarPremio() {
  return '<section><h2>Criar premio (qualquer pessoa pode, escolhendo a faixa)</h2><div class="row">' +
    '<div><label>Nome</label><input id="pNome"></div>' +
    '<div><label>Descricao</label><input id="pDesc"></div>' +
    '<div><label>Valor (R$)</label><input id="pValor" type="number" step="0.01"></div>' +
    '<div><label>Faixa</label><select id="pFaixa">' +
    FAIXAS.map((f) => '<option value="' + f + '">' + f + '</option>').join('') + '</select></div>' +
    '<button id="btnAddPremio">Criar premio</button></div>' +
    '<small>Faixas: mensal, trimestral, semestral e anual. O admin pode ajustar o valor depois.</small>' +
    '<div class="msg" id="msgPremio"></div></section>';
}

function ligarCriarPremio() {
  const btn = $('#btnAddPremio');
  btn.addEventListener('click', comLoading(btn, async () => {
    if (!$('#pNome').value.trim()) { $('#msgPremio').className = 'msg is-err'; $('#msgPremio').textContent = 'Informe o nome do prêmio.'; return; }
    try {
      await api('/premios', 'POST', {
        nome: $('#pNome').value.trim(), descricao: $('#pDesc').value.trim(),
        valor: $('#pValor').value, faixa: $('#pFaixa').value,
      });
      toast('Prêmio criado.', 'ok');
      viewPremios();
    } catch (e) { $('#msgPremio').className = 'msg is-err'; $('#msgPremio').textContent = e.message; }
  }));
}

function agruparPorFaixa(premios) {
  const grupos = {};
  FAIXAS.forEach((f) => { grupos[f] = []; });
  premios.forEach((p) => { (grupos[p.faixa] || (grupos[p.faixa] = [])).push(p); });
  return grupos;
}

async function viewPremios() {
  renderSkeleton([{ cols: 4, linhas: 2 }, { cols: 5, linhas: 5 }]);
  const [premios, mural, orc] = await Promise.all([api('/premios'), api('/mural-escolhas'), api('/orcamentos')]);
  const orcMap = {}; orc.forEach((o) => { orcMap[o.intervalo] = o.valor; });
  const grupos = agruparPorFaixa(premios);

  if (estado.usuario.papel === 'admin') {
    let html = formCriarPremio() + '<section><h2>Pool de premios por faixa (o admin edita o valor)</h2>';
    const temAlgum = FAIXAS.some((f) => grupos[f] && grupos[f].length);
    if (!temAlgum) html += vazio('Nenhum prêmio cadastrado', 'Crie o primeiro prêmio no formulário acima.');
    FAIXAS.forEach((f) => {
      if (!grupos[f] || grupos[f].length === 0) return;
      html += '<h3 class="faixa-head">Faixa ' + f + ' - orcamento ' + brl(orcMap[f] || 0) + '</h3>' +
        '<table><thead><tr><th>Nome</th><th>Descricao</th><th>Criado por</th><th>Valor</th><th></th></tr></thead><tbody>' +
        grupos[f].map((p) =>
          '<tr><td>' + esc(p.nome) + '</td><td>' + esc(p.descricao) + '</td><td>' + esc(p.criador || 'sistema') + '</td>' +
          '<td><input style="width:90px" type="number" step="0.01" value="' + p.valor + '" data-valor="' + p.id + '"></td>' +
          '<td><button data-salvar="' + p.id + '">salvar</button></td></tr>'
        ).join('') + '</tbody></table>';
    });
    html += '</section>' + muralHtml(mural);
    conteudo().innerHTML = html;
    ligarCriarPremio();
    conteudo().querySelectorAll('button[data-salvar]').forEach((b) => b.addEventListener('click', comLoading(b, async () => {
      const id = b.dataset.salvar;
      const valor = conteudo().querySelector('input[data-valor="' + id + '"]').value;
      try { await api('/premios/' + id, 'PUT', { valor }); toast('Valor atualizado.', 'ok'); }
      catch (e) { toast(e.message, 'err'); }
    })));
    return;
  }

  // jogador
  const minhas = new Set(await api('/minhas-escolhas'));
  let html = formCriarPremio() +
    '<section><h2>Minhas opcoes de premio (escolha de 2 a 5, pode mudar quando quiser)</h2>' +
    '<small>Voce recebe apenas UM premio quando ganhar. Essa lista e so um leque de opcoes pra quem for te premiar escolher o que entregar. O orcamento de cada faixa esta indicado pra te ajudar a escolher opcoes realistas.</small><div id="listaPremios">';
  const temAlgum = FAIXAS.some((f) => grupos[f] && grupos[f].length);
  if (!temAlgum) html += vazio('Nenhum prêmio disponível ainda', 'Crie um prêmio no formulário acima para começar.');
  FAIXAS.forEach((f) => {
    if (!grupos[f] || grupos[f].length === 0) return;
    html += '<h3 class="faixa-head">Faixa ' + f + ' - orcamento ' + brl(orcMap[f] || 0) + '</h3>' +
      grupos[f].map((p) =>
        '<label class="premio-opt">' +
        '<input type="checkbox" value="' + p.id + '"' + (minhas.has(p.id) ? ' checked' : '') + '>' +
        '<span><strong>' + esc(p.nome) + '</strong> <small>' + esc(p.descricao) + ' - ' + brl(p.valor) +
        ' - criado por ' + esc(p.criador || 'sistema') + '</small></span></label>'
      ).join('');
  });
  html += '</div><div class="row" style="margin-top:8px"><button id="btnSalvarEscolhas">Salvar escolhas</button></div>' +
    '<div class="msg" id="msgEscolhas"></div></section>' + muralHtml(mural);
  conteudo().innerHTML = html;
  ligarCriarPremio();

  const btnSalvar = $('#btnSalvarEscolhas');
  btnSalvar.addEventListener('click', comLoading(btnSalvar, async () => {
    const ids = [...conteudo().querySelectorAll('#listaPremios input:checked')].map((i) => Number(i.value));
    try {
      await api('/minhas-escolhas', 'PUT', { premioIds: ids });
      toast('Escolhas salvas.', 'ok');
      viewPremios();
    } catch (e) { $('#msgEscolhas').className = 'msg is-err'; $('#msgEscolhas').textContent = e.message; }
  }));
}

// ===================== ORCAMENTO (admin) =====================
async function viewOrcamento() {
  renderSkeleton([{ cols: 3, linhas: 4 }]);
  const orc = await api('/orcamentos');
  const mapa = {}; orc.forEach((o) => { mapa[o.intervalo] = o.valor; });
  conteudo().innerHTML =
    '<section><h2>Orcamento por intervalo (configuravel)</h2>' +
    '<table><thead><tr><th>Intervalo</th><th>Valor (R$)</th><th></th></tr></thead><tbody>' +
    FAIXAS.map((i) =>
      '<tr><td>' + i + '</td><td><input type="number" step="0.01" value="' + (mapa[i] || 0) + '" data-orc="' + i + '"></td>' +
      '<td><button data-salvar-orc="' + i + '">salvar</button></td></tr>'
    ).join('') + '</tbody></table><div class="msg" id="msgOrc"></div></section>';
  conteudo().querySelectorAll('button[data-salvar-orc]').forEach((b) => b.addEventListener('click', comLoading(b, async () => {
    const intervalo = b.dataset.salvarOrc;
    const valor = conteudo().querySelector('input[data-orc="' + intervalo + '"]').value;
    try { await api('/orcamentos', 'PUT', { intervalo, valor }); toast('Orçamento salvo.', 'ok'); }
    catch (e) { toast(e.message, 'err'); }
  })));
}

// ===================== RANKING (admin e jogador) =====================
async function viewRanking() {
  renderSkeleton([{ cols: 3, linhas: 4 }, { cols: 3, linhas: 6 }]);
  let resumo;
  try {
    resumo = await api('/ranking-resumo');
  } catch (e) {
    const rk = await api('/ranking?intervalo=geral');
    resumo = { geral: rk.ranking || [], trimestres: [], historico_mensal: [], semestre: null };
  }

  const ehAdmin = estado.usuario && estado.usuario.papel === 'admin';
  const trimestres = resumo.trimestres || [];
  const t1 = trimestres[0] || null;
  const t2 = trimestres[1] || null;
  const mesAtual = resumo.mes_atual || null;
  const historicoMensal = resumo.historico_mensal || [];
  const semestre = resumo.semestre || null;

  if (!estado.rankingFiltro) {
    estado.rankingFiltro = 'trimestre_1';
  }

  let dadosAtivos = {
    titulo: 'Classificação',
    subtitulo: '',
    inicio: '',
    fim: '',
    aviso: '',
    ranking: []
  };

  if (estado.rankingFiltro === 'trimestre_1' && t1) {
    dadosAtivos = {
      titulo: '1º Trimestre (Concluído Oficial)',
      subtitulo: t1.rotulo,
      inicio: t1.inicio,
      fim: t1.fim,
      aviso: 'Trimestre encerrado de 3 meses completos (Junho a Agosto/2026). Campeão trimestral oficial definido!',
      ranking: t1.ranking || []
    };
  } else if (estado.rankingFiltro === 'trimestre_2' && t2) {
    dadosAtivos = {
      titulo: '2º Trimestre (Atual em andamento)',
      subtitulo: t2.rotulo,
      inicio: t2.inicio,
      fim: t2.fim,
      aviso: '2º Trimestre em andamento (Setembro a Novembro/2026). Contabilizando as noites já jogadas de Setembro e Outubro (2 de 3 meses).',
      ranking: t2.ranking || []
    };
  } else if (estado.rankingFiltro === 'mes_atual' && mesAtual) {
    dadosAtivos = {
      titulo: `Mês Atual (${mesAtual.rotulo})`,
      subtitulo: `Período: ${fmtPeriodoBR(mesAtual.inicio, mesAtual.fim)}`,
      inicio: mesAtual.inicio,
      fim: mesAtual.fim,
      aviso: 'Pontuação das rodadas disputadas no mês corrente de Outubro/2026.',
      ranking: mesAtual.ranking || []
    };
  } else if (estado.rankingFiltro === 'historico_mensal') {
    const selMesRef = estado.rankingMesSelecionado || (historicoMensal.length ? historicoMensal[historicoMensal.length - 1].mes_ref : '');
    const mAlvo = historicoMensal.find(m => m.mes_ref === selMesRef) || historicoMensal[historicoMensal.length - 1] || null;
    if (mAlvo) {
      dadosAtivos = {
        titulo: `Histórico Mensal — ${mAlvo.rotulo}`,
        subtitulo: `Período: ${fmtPeriodoBR(mAlvo.inicio, mAlvo.fim)}`,
        inicio: mAlvo.inicio,
        fim: mAlvo.fim,
        aviso: mAlvo.status === 'concluido' ? `Mês concluído. Vencedor oficial: ${mAlvo.vencedor ? mAlvo.vencedor.nome : 'Empate'}.` : 'Mês atual em andamento.',
        ranking: mAlvo.ranking || []
      };
    }
  } else if (estado.rankingFiltro === 'semestral' && semestre) {
    dadosAtivos = {
      titulo: '1º Semestre (Em andamento)',
      subtitulo: semestre.rotulo,
      inicio: semestre.inicio,
      fim: semestre.fim,
      aviso: `O campeonato iniciou em ${fmtDataBR(resumo.inicio_campeonato)}. Decorreram 5 meses até o momento. O 1º Semestre completará ao final de Novembro/2026 (ainda não chegou em 6 meses).`,
      ranking: semestre.ranking || []
    };
  } else {
    dadosAtivos = {
      titulo: 'Classificação Geral Acumulada',
      subtitulo: `Desde a primeira noite (${fmtDataBR(resumo.inicio_campeonato)}) até hoje (${fmtDataBR(resumo.hoje)})`,
      inicio: resumo.inicio_campeonato,
      fim: resumo.hoje,
      aviso: 'Pontuação total somada de todas as noites fechadas da temporada.',
      ranking: resumo.geral || []
    };
  }

  // Cards de Vencedores Reais
  let htmlDestaques = '<div class="grid-destaques">';

  // 1º Trimestre
  if (t1) {
    htmlDestaques += `
      <div class="card-destaque destaque-ouro">
        <div class="card-top">
          <span class="card-tit">🏆 Campeão 1º Trimestre</span>
          <span class="pill-badge pill-ok">Concluído</span>
        </div>
        <div class="card-corpo">
          <div class="card-periodo">📅 ${fmtPeriodoBR(t1.inicio, t1.fim)}</div>
          <div class="card-nome"><span class="trofeu">🥇</span> ${t1.vencedor ? esc(t1.vencedor.nome) : '-'}</div>
          <div class="card-pontos">${t1.vencedor ? t1.vencedor.pontos : 0} pontos</div>
        </div>
        <div class="card-sub">
          <strong>2º</strong> ${t1.ranking[1] ? esc(t1.ranking[1].nome) + ' (' + t1.ranking[1].pontos + ' pts)' : '-'} · 
          <strong>3º</strong> ${t1.ranking[2] ? esc(t1.ranking[2].nome) + ' (' + t1.ranking[2].pontos + ' pts)' : '-'}
        </div>
      </div>`;
  }

  // 2º Trimestre
  if (t2) {
    htmlDestaques += `
      <div class="card-destaque destaque-azul">
        <div class="card-top">
          <span class="card-tit">🌟 Líder 2º Trimestre Atual</span>
          <span class="pill-badge pill-info">Em andamento (2/3 meses)</span>
        </div>
        <div class="card-corpo">
          <div class="card-periodo">📅 ${fmtPeriodoBR(t2.inicio, t2.fim)}</div>
          <div class="card-nome"><span class="trofeu">⚡</span> ${t2.lider ? esc(t2.lider.nome) : '-'} <small style="font-size:12px;color:var(--blue-700);font-weight:700">(Líder)</small></div>
          <div class="card-pontos">${t2.lider ? t2.lider.pontos : 0} pontos</div>
        </div>
        <div class="card-sub">
          <strong>2º</strong> ${t2.ranking[1] ? esc(t2.ranking[1].nome) + ' (' + t2.ranking[1].pontos + ' pts)' : '-'} · 
          <strong>3º</strong> ${t2.ranking[2] ? esc(t2.ranking[2].nome) + ' (' + t2.ranking[2].pontos + ' pts)' : '-'}
        </div>
      </div>`;
  }

  // Mês Atual
  if (mesAtual) {
    htmlDestaques += `
      <div class="card-destaque">
        <div class="card-top">
          <span class="card-tit">⚡ Líder Mês Atual (${esc(mesAtual.rotulo)})</span>
          <span class="pill-badge pill-info">Mês Vigente</span>
        </div>
        <div class="card-corpo">
          <div class="card-periodo">📅 ${fmtPeriodoBR(mesAtual.inicio, mesAtual.fim)}</div>
          <div class="card-nome">${mesAtual.vencedor ? esc(mesAtual.vencedor.nome) : '-'} <small style="font-size:12px;color:var(--ok);font-weight:700">(Líder)</small></div>
          <div class="card-pontos">${mesAtual.vencedor ? mesAtual.vencedor.pontos : 0} pontos</div>
        </div>
        <div class="card-sub">
          <strong>2º</strong> ${mesAtual.ranking[1] ? esc(mesAtual.ranking[1].nome) + ' (' + mesAtual.ranking[1].pontos + ' pts)' : '-'} · 
          <strong>3º</strong> ${mesAtual.ranking[2] ? esc(mesAtual.ranking[2].nome) + ' (' + mesAtual.ranking[2].pontos + ' pts)' : '-'}
        </div>
      </div>`;
  }

  htmlDestaques += '</div>';

  // Régua horizontal com histórico dos vencedores mês a mês
  let htmlRegua = '<div class="regua-secao">' +
    '<div class="regua-tit">Histórico Real de Vencedores Mês a Mês</div>' +
    '<div class="regua-meses">';
  historicoMensal.forEach((hm) => {
    const isAtual = hm.status === 'em_andamento';
    htmlRegua += `
      <div class="item-mes ${isAtual ? 'is-atual' : ''}">
        <div class="item-mes-nome">${esc(hm.rotulo)}</div>
        <div class="item-mes-venc">${isAtual ? '⚡ ' : '🏆 '}${hm.vencedor ? esc(hm.vencedor.nome) : 'Nenhum'}</div>
        <div class="item-mes-pts">${hm.vencedor ? hm.vencedor.pontos + ' pts' : '-'}</div>
        <div><small style="font-size:10.5px;color:var(--muted)">${isAtual ? 'Em andamento' : 'Concluído'}</small></div>
      </div>`;
  });
  htmlRegua += '</div></div>';

  // Subnavegação de filtros
  const botoesFiltro = [
    { id: 'trimestre_1', rotulo: '🏆 1º Trimestre (Concluído)' },
    { id: 'trimestre_2', rotulo: '🌟 2º Trimestre (Atual)' },
    { id: 'mes_atual', rotulo: '⚡ Mês Atual' },
    { id: 'historico_mensal', rotulo: '📅 Histórico Mês a Mês' },
    { id: 'semestral', rotulo: '⏳ 1º Semestre (Em andamento)' },
    { id: 'geral', rotulo: '📊 Geral Acumulado' },
  ];

  let htmlSubnav = '<div class="subnav-pills">';
  botoesFiltro.forEach((bf) => {
    htmlSubnav += `<button class="${estado.rankingFiltro === bf.id ? 'ativa' : ''}" data-filtro="${bf.id}">${bf.rotulo}</button>`;
  });
  htmlSubnav += '</div>';

  let htmlSeletorMes = '';
  if (estado.rankingFiltro === 'historico_mensal') {
    const selMesRef = estado.rankingMesSelecionado || (historicoMensal.length ? historicoMensal[historicoMensal.length - 1].mes_ref : '');
    htmlSeletorMes = '<div class="row" style="margin-bottom:12px"><div><label>Selecione o Mês</label><select id="selMesHistorico">' +
      historicoMensal.map((hm) => `<option value="${hm.mes_ref}" ${hm.mes_ref === selMesRef ? 'selected' : ''}>${hm.rotulo} ${hm.status === 'em_andamento' ? '(Mês Atual em andamento)' : '(Encerrado)'}</option>`).join('') +
      '</select></div></div>';
  }

  // Tabela de Classificação
  const rankingExibir = ehAdmin ? dadosAtivos.ranking : dadosAtivos.ranking.slice(0, 3);
  let htmlTabela = `
    <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;margin-top:10px">
      <h3 style="margin:0">${esc(dadosAtivos.titulo)}</h3>
      <small style="font-weight:700;color:var(--blue-700)">📅 ${fmtPeriodoBR(dadosAtivos.inicio, dadosAtivos.fim)}</small>
    </div>
    ${dadosAtivos.aviso ? `<div class="banner-info">${ICON.info}<span>${esc(dadosAtivos.aviso)}</span></div>` : ''}
    <p><small>${ehAdmin ? 'Visão completa de todos os jogadores (Admin).' : 'Top 3 com pódio destacado. Demais pontuações logo abaixo.'}</small></p>
    <table><thead><tr><th>Pos</th><th>Jogador</th><th>Pontuação</th></tr></thead><tbody>
    ${rankingExibir.map((l, i) => {
      let badgePos = `${i + 1}º`;
      if (i === 0) badgePos = '<span class="med-pos med-ouro">🥇 1º</span>';
      else if (i === 1) badgePos = '<span class="med-pos med-prata">🥈 2º</span>';
      else if (i === 2) badgePos = '<span class="med-pos med-bronze">🥉 3º</span>';
      return `<tr><td>${badgePos}</td><td><strong>${esc(l.nome)}</strong></td><td><strong style="color:var(--blue-700)">${l.pontos}</strong> pts</td></tr>`;
    }).join('')}
    </tbody></table>`;

  if (!ehAdmin && dadosAtivos.ranking.length > 3) {
    htmlTabela += `
      <h4 style="margin:18px 0 8px;font-size:13px;color:var(--charcoal);text-transform:uppercase;letter-spacing:.05em">Demais Participantes (Transparência)</h4>
      <table><thead><tr><th>Pos</th><th>Jogador</th><th>Pontuação</th></tr></thead><tbody>
      ${dadosAtivos.ranking.slice(3).map((l, i) => `<tr><td>${i + 4}º</td><td>${esc(l.nome)}</td><td>${l.pontos} pts</td></tr>`).join('')}
      </tbody></table>`;
  }

  conteudo().innerHTML = `
    <section>
      <h2>Champions Dilis — Rankings & Campeões Oficiais</h2>
      ${htmlDestaques}
      ${htmlRegua}
      <h2 style="margin-top:24px">Tabelas de Classificação por Período</h2>
      ${htmlSubnav}
      ${htmlSeletorMes}
      ${htmlTabela}
    </section>`;

  conteudo().querySelectorAll('.subnav-pills button[data-filtro]').forEach((btn) => {
    btn.addEventListener('click', () => {
      estado.rankingFiltro = btn.dataset.filtro;
      viewRanking();
    });
  });

  const selMes = $('#selMesHistorico');
  if (selMes) {
    selMes.addEventListener('change', (e) => {
      estado.rankingMesSelecionado = e.target.value;
      viewRanking();
    });
  }
}

// ===================== MARCAR PRESENCA (jogador) =====================
async function viewPresenca() {
  conteudo().innerHTML =
    '<section><h2>Marcar presenca</h2>' +
    '<p><small>Digite o codigo de 4 digitos que o admin passou na noite. Isso te marca como presente e vale +' + estado.bonusPresenca + ' pontos quando a noite fechar.</small></p>' +
    '<div class="row"><div><label>Codigo</label><input id="codPresenca" maxlength="4" inputmode="numeric" placeholder="0000" style="font-size:20px;width:110px;letter-spacing:4px"></div>' +
    '<button id="btnMarcar">Marcar presenca</button></div><div class="msg" id="msgPresenca"></div></section>';
  const btn = $('#btnMarcar');
  $('#codPresenca').addEventListener('keydown', (e) => { if (e.key === 'Enter') btn.click(); });
  btn.addEventListener('click', comLoading(btn, async () => {
    const codigo = $('#codPresenca').value.trim();
    if (!codigo) { $('#msgPresenca').className = 'msg is-err'; $('#msgPresenca').textContent = 'Informe o código.'; return; }
    try {
      const r = await api('/presenca', 'POST', { codigo });
      $('#msgPresenca').className = '';
      $('#msgPresenca').innerHTML = '<div class="feedback-ok">' + ICON.ok + 'Presença confirmada na noite: <strong>' + esc(r.noite.nome) + '</strong></div>';
      toast('Presença confirmada.', 'ok');
      $('#codPresenca').value = '';
    } catch (e) { $('#msgPresenca').className = 'msg is-err'; $('#msgPresenca').textContent = e.message; }
  }));
}

// ===================== MINHAS NOITES (jogador) =====================
async function viewMinhas() {
  renderSkeleton([{ cols: 5, linhas: 5 }]);
  const hist = await api('/meu-historico');
  conteudo().innerHTML =
    '<section><h2>Minhas noites</h2>' +
    (hist.length === 0 ? vazio('Você ainda não tem noites', 'Marque presença em uma noite para começar a pontuar.') :
      '<table><thead><tr><th>Data</th><th>Noite</th><th>Status</th><th>Situacao</th><th>Pontos</th></tr></thead><tbody>' +
      hist.map((h) => {
        let situacao, pontos = '-';
        if (h.status === 'aberta') {
          situacao = h.presente ? 'presente (em aberto)' : 'ainda nao marcou';
        } else if (h.presente && h.posicao != null) {
          situacao = 'participou (' + h.posicao + 'o)';
          pontos = h.total != null ? h.total : 0;
        } else if (h.presente) {
          situacao = 'presente (sem colocacao)';
          pontos = 0;
        } else {
          situacao = 'faltou';
          pontos = 0;
        }
        return '<tr><td><strong>' + fmtDataBR(h.data) + '</strong></td><td>' + esc(h.nome) + '</td><td>' + h.status + '</td><td>' + situacao + '</td><td>' + pontos + '</td></tr>';
      }).join('') + '</tbody></table>') + '</section>';
}

// ===================== PREMIACAO (admin) =====================
async function viewPremiacao() {
  renderSkeleton([{ cols: 5, linhas: 6 }]);
  const faixa = estado.premFaixa || 'mensal';
  const ref = estado.premRef || hojeLocalISO();

  // Opções de períodos reais por faixa
  const opcoesPeriodos = {
    trimestral: [
      { rotulo: '1º Trimestre (01/06/2026 a 31/08/2026) — Concluído (Campeão: Hiago Truta)', ref: '2026-08-15' },
      { rotulo: '2º Trimestre (01/09/2026 a 30/11/2026) — Em andamento (Líder: Danilo)', ref: '2026-10-10' },
    ],
    mensal: [
      { rotulo: 'Outubro/2026 (01/10/2026 a 31/10/2026) — Mês Atual', ref: '2026-10-10' },
      { rotulo: 'Setembro/2026 (01/09/2026 a 30/09/2026) — Concluído (Vencedor: Thyago)', ref: '2026-09-15' },
      { rotulo: 'Agosto/2026 (01/08/2026 a 31/08/2026) — Concluído (Vencedor: Ednilton)', ref: '2026-08-15' },
      { rotulo: 'Julho/2026 (01/07/2026 a 31/07/2026) — Concluído (Vencedor: Pedro S.)', ref: '2026-07-15' },
      { rotulo: 'Junho/2026 (01/06/2026 a 30/06/2026) — Concluído (Vencedor: Thyago)', ref: '2026-06-15' },
    ],
    semestral: [
      { rotulo: '1º Semestre (01/06/2026 a 30/11/2026) — Em andamento (5 de 6 meses)', ref: '2026-10-10' },
    ],
    anual: [
      { rotulo: 'Temporada 2026/2027 (01/06/2026 a 31/05/2027) — Em andamento', ref: '2026-10-10' },
    ]
  };

  const periodosDisponiveis = opcoesPeriodos[faixa] || [];
  const ctx = await api('/premiacao/contexto?faixa=' + faixa + '&ref=' + ref);

  let html = '<section><h2>Premiar vencedores</h2><div class="row">' +
    '<div><label>Faixa</label><select id="premFaixa">' +
    FAIXAS.map((f) => '<option value="' + f + '"' + (f === faixa ? ' selected' : '') + '>' + f + '</option>').join('') + '</select></div>' +
    (periodosDisponiveis.length ?
      '<div><label>Ciclo / Período Oficial</label><select id="premPeriodoSel">' +
      periodosDisponiveis.map((p) => '<option value="' + p.ref + '"' + (p.ref === ref ? ' selected' : '') + '>' + esc(p.rotulo) + '</option>').join('') +
      '</select></div>' : '') +
    '<div><label>Data de referência (DD/MM/AAAA)</label><input id="premRef" type="date" value="' + ref + '"></div>' +
    '<button id="btnCarregarPrem">Carregar</button></div>' +
    '<p><small>Período Oficial: <strong>' + fmtPeriodoRefBR(ctx.faixa, ctx.periodo_ref) + '</strong> (' + fmtPeriodoBR(ctx.inicio, ctx.fim) + '). ' +
    'Orçamento da faixa: ' + brl(ctx.orcamento) + '. Já premiado: ' + brl(ctx.total_premiado) + '. ' +
    'Restante: <strong class="' + (ctx.restante < 0 ? 'is-err' : 'is-ok') + '">' + brl(ctx.restante) + '</strong>.</small></p>' +
    '<table><thead><tr><th>Pos</th><th>Jogador</th><th>Pontos</th><th>Premio a entregar (da lista do jogador)</th><th></th></tr></thead><tbody>';

  ctx.ranking.forEach((r, i) => {
    const jaPrem = ctx.premiados.find((p) => p.usuario_id === r.usuario_id);
    let celula;
    if (r.opcoes.length === 0) {
      celula = '<td><small>sem opcoes dessa faixa na lista do jogador</small></td><td></td>';
    } else {
      celula = '<td><select data-prem-sel="' + r.usuario_id + '">' +
        r.opcoes.map((o) => '<option value="' + o.premio_id + '"' + (jaPrem && jaPrem.premio_id === o.premio_id ? ' selected' : '') + '>' + esc(o.nome) + ' (' + brl(o.valor) + ')</option>').join('') +
        '</select></td><td><button data-premiar="' + r.usuario_id + '">' + (jaPrem ? 'Atualizar' : 'Premiar') + '</button></td>';
    }
    html += '<tr><td>' + (i + 1) + 'o</td><td>' + esc(r.nome) + (jaPrem ? ' <span class="pill">premiado</span>' : '') + '</td><td>' + r.pontos + '</td>' + celula + '</tr>';
  });
  html += '</tbody></table>';

  html += '<h3 class="faixa-head">Premiacoes deste periodo</h3>';
  if (ctx.premiados.length === 0) {
    html += vazio('Nada premiado neste período', 'Escolha um prêmio da lista de um ganhador e clique em Premiar.');
  } else {
    html += '<table><thead><tr><th>Ganhador</th><th>Premio</th><th>Valor</th><th>Data</th><th></th></tr></thead><tbody>' +
      ctx.premiados.map((p) => '<tr><td>' + esc(p.nome) + '</td><td>' + esc(p.premio_nome) + '</td><td>' + brl(p.valor) + '</td><td><small>' + fmtDataBR(p.data) + '</small></td>' +
        '<td><button data-remover-prem="' + p.id + '">remover</button></td></tr>').join('') + '</tbody></table>';
  }
  html += '<div class="msg" id="msgPrem"></div></section>';
  conteudo().innerHTML = html;

  const selFaixa = $('#premFaixa');
  if (selFaixa) {
    selFaixa.addEventListener('change', (e) => {
      estado.premFaixa = e.target.value;
      const opts = opcoesPeriodos[estado.premFaixa];
      if (opts && opts[0]) {
        estado.premRef = opts[0].ref;
      }
      viewPremiacao();
    });
  }

  const selPer = $('#premPeriodoSel');
  if (selPer) {
    selPer.addEventListener('change', (e) => {
      estado.premRef = e.target.value;
      const inp = $('#premRef');
      if (inp) inp.value = e.target.value;
      viewPremiacao();
    });
  }

  const btnCar = $('#btnCarregarPrem');
  btnCar.addEventListener('click', comLoading(btnCar, async () => {
    estado.premFaixa = $('#premFaixa').value;
    estado.premRef = $('#premRef').value;
    await viewPremiacao();
  }));

  conteudo().querySelectorAll('button[data-premiar]').forEach((b) => b.addEventListener('click', comLoading(b, async () => {
    const uid = Number(b.dataset.premiar);
    const sel = conteudo().querySelector('select[data-prem-sel="' + uid + '"]');
    try {
      await api('/premiacoes', 'POST', { faixa: ctx.faixa, periodo_ref: ctx.periodo_ref, usuario_id: uid, premio_id: Number(sel.value) });
      toast('Ganhador premiado.', 'ok');
      viewPremiacao();
    } catch (e) { $('#msgPrem').className = 'msg is-err'; $('#msgPrem').textContent = e.message; }
  })));

  conteudo().querySelectorAll('button[data-remover-prem]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await confirmar({
      titulo: 'Remover premiação?',
      mensagem: 'A premiação volta a ficar em aberto para este período.',
      confirmar: 'Remover', perigo: true,
    });
    if (!ok) return;
    await exec(b, async () => {
      try { await api('/premiacoes/' + b.dataset.removerPrem, 'DELETE'); toast('Premiação removida.', 'ok'); viewPremiacao(); }
      catch (e) { toast(e.message, 'err'); }
    });
  }));
}

// ===================== PREMIACOES (geral, todos veem) =====================
async function viewPremiados() {
  renderSkeleton([{ cols: 6, linhas: 5 }]);
  const lista = await api('/premiacoes');
  conteudo().innerHTML =
    '<section><h2>Premiações Concedidas (Histórico Oficial)</h2>' +
    (lista.length === 0 ? vazio('Nenhuma premiação ainda', 'As premiações registradas aparecem aqui.') :
      '<table><thead><tr><th>Faixa</th><th>Período</th><th>Ganhador</th><th>Prêmio</th><th>Valor</th><th>Data</th></tr></thead><tbody>' +
      lista.map((p) => '<tr><td><span class="pill">' + esc(p.faixa) + '</span></td><td><strong>' + fmtPeriodoRefBR(p.faixa, p.periodo_ref) + '</strong></td><td><strong>' + esc(p.ganhador) + '</strong></td><td>' + esc(p.premio) + '</td><td>' + brl(p.valor) + '</td><td><small>' + fmtDataBR(p.data) + '</small></td></tr>').join('') +
      '</tbody></table>') + '</section>';
}

// ===================== RETOMAR SESSAO =====================
if (estado.token) {
  conteudo().innerHTML = '<div class="boot"><span class="spinner" role="status" aria-label="Carregando"></span><small>Carregando…</small></div>';
  document.getElementById('telaLogin').classList.add('hidden');
  api('/me').then((u) => { estado.usuario = u; iniciarApp(); }).catch(() => sair());
}