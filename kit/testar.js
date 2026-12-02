// Testes das partes puras da extensão (sem rede): node kit/testar.js
'use strict';

const assert = require('assert');
const Regras = require('../extensao/lib/regras.js');
require('../extensao/lib/psoffice.js');
const { serializar, codificar1252, atributos } = globalThis.PSOffice._interno;

// Os testes rodam em ordem, um por vez (alguns são assíncronos).
const testes = [];
function teste(nome, fn) {
  testes.push([nome, fn]);
}

teste('dias úteis ignoram fim de semana e feriado', () => {
  const uteis = Regras.diasUteis('2026-10-09', '2026-10-13', new Set(['2026-10-12']));
  assert.deepStrictEqual(uteis, ['2026-10-09', '2026-10-13']);
});

teste('semana começa no domingo', () => {
  assert.strictEqual(Regras.inicioDaSemana('2026-10-23'), '2026-10-18');
  assert.strictEqual(Regras.inicioDaSemana('2026-10-18'), '2026-10-18');
});

teste('data local usa o fuso de São Paulo', () => {
  assert.strictEqual(Regras.dataLocal('2026-10-23T01:30:00Z'), '2026-10-22');
  assert.strictEqual(Regras.horaLocal('2026-10-23T01:30:00Z'), '22:30');
});

teste('chaves do Jira sem falsos positivos', () => {
  assert.deepStrictEqual(Regras.extrairChaves('feature/ABC-12 usa UTF-8 e SHA-256; ABC-12 de novo, XYZ-3'), ['ABC-12', 'XYZ-3']);
  assert.deepStrictEqual(Regras.extrairChaves('ABC-1 XYZ-2', ['XYZ']), ['XYZ-2']);
});

teste('comentário só com links do Jira; títulos do GitHub apenas se a opção estiver ligada', () => {
  const itens = [{ fonte: 'commit', repo: 'org/api', texto: 'ABC-7 corrige o lote' }, { fonte: 'push', repo: 'org/api', texto: 'feature/ABC-9' }];
  assert.strictEqual(Regras.montarComentario(itens, { jiraBase: 'https://j/browse/' }), 'https://j/browse/ABC-7\nhttps://j/browse/ABC-9');
  const semChave = [{ fonte: 'commit', repo: 'org/api', texto: 'ajusta README' }];
  assert.strictEqual(Regras.montarComentario(semChave, {}), '');
  assert.strictEqual(Regras.montarComentario(semChave, { justificativaComTitulos: true }), 'api: ajusta README');
});

teste('dia lançado sem justificativa e sem chave do Jira não vira sugestão vazia', () => {
  const semana = {
    inicio: '2026-10-18',
    atividades: [{ atribId: '1' }],
    celulas: [{ atribId: '1', data: '2026-10-20', minutos: 480, temComentario: false, travado: false }],
  };
  const evidencias = { '2026-10-20': [{ ts: '2026-10-20T10:00:00-03:00', fonte: 'pr', repo: 'org/api', texto: 'ajusta README' }] };
  const a = Regras.analisarSemana({ semana, ausencias: [], feriados: new Set(), evidencias, cfg: {}, hoje: '2026-10-23' });
  assert.strictEqual(a.dias[2].situacao, 'ok');
});

teste('ponte só aceita os GETs da lista', () => {
  const { caminhoPermitido } = require('../extensao/ponte/ponte.js');
  const ok = ['/user', '/users/eu/events?per_page=100&page=1', '/search/issues?q=involves%3Aeu', '/search/commits?q=author%3Aeu'];
  const nao = ['/users/outro/events', '/repos/org/api/contents/x', '/user/../repos/org/api', '/search/code?q=senha', 'https://evil.example/user', '/orgs/org/actions/secrets'];
  for (const c of ok) assert.ok(caminhoPermitido(c, 'eu'), c);
  for (const c of nao) assert.ok(!caminhoPermitido(c, 'eu'), c);
});

function semanaFicticia(minutos) {
  const dias = Regras.intervalo('2026-10-18', '2026-10-24');
  return {
    inicio: '2026-10-18',
    atividades: [{ atribId: '1', projeto: 'PROJ', atividade: 'Dev', ept: 100 }, { atribId: '2', projeto: 'INTERNO', atividade: 'Staff', ept: 10 }],
    celulas: dias.flatMap((d) => [
      { atribId: '1', data: d, minutos: (minutos[d] || 0), temComentario: false, travado: false, aponId: null, params: {} },
      { atribId: '2', data: d, minutos: 0, temComentario: false, travado: false, aponId: null, params: {} },
    ]),
  };
}

teste('análise da semana: horas, ausência, justificativa, futuro e hora extra', () => {
  const ev = (dia, hora, texto) => ({ ts: `${dia}T${hora}:00-03:00`, fonte: 'pr', repo: 'org/api', texto, url: '' });
  const evidencias = {
    '2026-10-19': [ev('2026-10-19', '10:00', 'ABC-1 [PRD] deploy')],
    '2026-10-20': [ev('2026-10-20', '09:00', 'ABC-2'), ev('2026-10-20', '21:40', 'ABC-2 [PRD] sobe em produção')],
    '2026-10-21': [ev('2026-10-21', '11:00', 'ABC-3')],
    '2026-10-23': [ev('2026-10-23', '10:00', 'ABC-5')],
  };
  const ausencias = [{ dias: ['2026-10-22'], situacao: 'Em aprovação', tipo: 'PJ - Ausência' }];
  const a = Regras.analisarSemana({
    semana: semanaFicticia({ '2026-10-21': 480 }),
    ausencias,
    feriados: new Set(),
    evidencias,
    cfg: { jornadaHoras: 8, jiraBase: 'https://j/browse/' },
    hoje: '2026-10-22',
  });
  const sit = Object.fromEntries(a.dias.map((d) => [d.data, d.situacao]));
  assert.strictEqual(a.principal, '1');
  assert.deepStrictEqual(sit, {
    '2026-10-18': 'fim-de-semana',
    '2026-10-19': 'sugerir-horas',
    '2026-10-20': 'sugerir-horas',
    '2026-10-21': 'sem-justificativa',
    '2026-10-22': 'ausencia',
    '2026-10-23': 'futuro',
    '2026-10-24': 'fim-de-semana',
  });
  const ter = a.dias[2];
  assert.strictEqual(ter.sugestao.horas, 8);
  assert.strictEqual(ter.sugestao.comentario, 'https://j/browse/ABC-2');
  assert.deepStrictEqual([ter.extra.ultimo, ter.extra.horas, ter.extra.alvo], ['21:40', 0.5, 8.5]);
  assert.strictEqual(ter.extra.prd.length, 1);
  assert.deepStrictEqual(Regras.pendencias(a).map((d) => d.data), ['2026-10-19', '2026-10-20']);
});

teste('hoje sem atividade ainda não vira sugestão de ausência', () => {
  const a = Regras.analisarSemana({ semana: semanaFicticia({}), ausencias: [], feriados: new Set(), evidencias: {}, cfg: {}, hoje: '2026-10-19' });
  assert.strictEqual(a.dias[1].situacao, 'hoje');
  assert.strictEqual(Regras.pendencias(a).length, 0);
});

teste('dia lançado e não enviado pode ser ajustado; enviado não', () => {
  const semana = {
    inicio: '2026-10-18',
    atividades: [{ atribId: '1' }],
    celulas: [
      { atribId: '1', data: '2026-10-20', minutos: 480, temComentario: true, travado: false, aponId: '10' },
      { atribId: '1', data: '2026-10-21', minutos: 480, temComentario: true, travado: true, aponId: '11' },
    ],
  };
  const evidencias = { '2026-10-20': [{ ts: '2026-10-20T21:00:00-03:00', fonte: 'pr', repo: 'org/api', texto: 'ABC-1 [PRD]' }] };
  const a = Regras.analisarSemana({ semana, ausencias: [], feriados: new Set(), evidencias, cfg: { jiraBase: 'https://j/browse/' }, hoje: '2026-10-23' });
  assert.deepStrictEqual([a.dias[2].ajuste.horas, a.dias[2].ajuste.comentarioSugerido], [8, 'https://j/browse/ABC-1']);
  assert.deepStrictEqual([a.dias[2].extra.horas, a.dias[2].extra.coberto], [0.5, false]);
  assert.strictEqual(a.dias[3].ajuste, undefined);
});

teste('revisão lista o que mudaria: horas novas, links que faltam e hora extra desmarcada', () => {
  const semana = {
    inicio: '2026-10-18',
    atividades: [{ atribId: '1' }],
    celulas: [
      { atribId: '1', data: '2026-10-19', minutos: 0, temComentario: false, travado: false, aponId: null },
      { atribId: '1', data: '2026-10-20', minutos: 480, temComentario: true, travado: false, aponId: '20' },
      { atribId: '1', data: '2026-10-21', minutos: 480, temComentario: true, travado: true, aponId: '21' },
    ],
  };
  const ev = (dia, hora, texto) => ({ ts: `${dia}T${hora}:00-03:00`, fonte: 'pr', repo: 'org/api', texto, url: '' });
  const evidencias = {
    '2026-10-19': [ev('2026-10-19', '10:00', 'ABC-1')],
    '2026-10-20': [ev('2026-10-20', '10:00', 'ABC-2'), ev('2026-10-20', '20:30', 'ABC-3 [PRD]')],
    '2026-10-21': [ev('2026-10-21', '10:00', 'ABC-4')],
  };
  const cfg = { jornadaHoras: 8, jiraBase: 'https://j/browse/' };
  const a = Regras.analisarSemana({ semana, ausencias: [], feriados: new Set(), evidencias, cfg, hoje: '2026-10-23' });
  const m = Regras.montarMudancas(a, { '2026-10-20': 'https://j/browse/ABC-2' });
  assert.deepStrictEqual(m.map((x) => [x.data, x.tipo, x.marcada]), [
    ['2026-10-19', 'lancar', true],
    ['2026-10-20', 'links', true],
    ['2026-10-20', 'extra', false],
  ]);
  assert.strictEqual(m[1].depois.comentario, 'https://j/browse/ABC-2\nhttps://j/browse/ABC-3');
  assert.deepStrictEqual([m[2].antes.horas, m[2].depois.horas], [8, 8.5]);
});

teste('fim de semana e feriado com atividade: mesmo fluxo do dia útil, sem cobrar e desmarcado na revisão', () => {
  const ev = (dia, hora, fonte, texto) => ({ ts: `${dia}T${hora}:00-03:00`, fonte, repo: 'org/api', texto, url: '' });
  const evidencias = {
    // Domingo: commit e revisão na mesma sessão (19:50-20:19 = 29 + 30 min -> 1h), link só do commit.
    '2026-10-18': [ev('2026-10-18', '19:50', 'commit', 'ABC-9 corrige'), ev('2026-10-18', '20:19', 'revisao', 'XYZ-1 do colega')],
    // Feriado numa segunda: um PR às 15h.
    '2026-10-19': [ev('2026-10-19', '15:00', 'pr', 'ABC-10 [PRD] deploy')],
  };
  const cfg = { jornadaHoras: 8, jiraBase: 'https://j/browse/' };
  const a = Regras.analisarSemana({ semana: semanaFicticia({}), ausencias: [], feriados: new Set(['2026-10-19']), evidencias, cfg, hoje: '2026-10-20' });
  const [dom, seg] = a.dias;
  assert.deepStrictEqual([dom.situacao, dom.util, dom.feriado, dom.sugestao.horas, dom.sugestao.comentario], ['sugerir-horas', false, false, 1, 'https://j/browse/ABC-9']);
  assert.deepStrictEqual([seg.situacao, seg.feriado, seg.sugestao.horas], ['sugerir-horas', true, 0.5]);
  // Não são pendência: o selo do ícone e o resumo do painel não cobram fim de semana nem feriado.
  assert.strictEqual(Regras.pendencias(a).length, 0);
  const m = Regras.montarMudancas(a, {});
  assert.deepStrictEqual(m.map((x) => [x.data, x.tipo, x.marcada]), [['2026-10-18', 'lancar', false], ['2026-10-19', 'lancar', false]]);
  assert.match(m[0].nota, /^~1h fora do expediente em 1 sessão \(19:50–20:19\)$/);
  // Semana já enviada (travada) ou sem atividade: continua só "Fim de semana".
  const semAtividade = Regras.analisarSemana({ semana: semanaFicticia({}), ausencias: [], feriados: new Set(), evidencias: {}, cfg, hoje: '2026-10-20' });
  assert.strictEqual(semAtividade.dias[0].situacao, 'fim-de-semana');
  const travada = semanaFicticia({});
  travada.celulas.forEach((c) => (c.travado = true));
  assert.strictEqual(Regras.analisarSemana({ semana: travada, ausencias: [], feriados: new Set(), evidencias, cfg, hoje: '2026-10-20' }).dias[0].situacao, 'fim-de-semana');
});

const evento = (ts, fonte = 'commit') => ({ ts, fonte, repo: 'org/api', texto: 'x' });

teste('hora extra por sessões: eventos próximos somam, isolados valem meia hora', () => {
  // Um review isolado no domingo: meia hora, não "o dia todo".
  assert.strictEqual(Regras.indicioHoraExtra([evento('2026-10-25T20:19:00-03:00')], {}, false).horas, 0.5);
  // Fim de semana: 14:00 e 17:10 estão longe um do outro, são duas sessões de meia hora.
  const tarde = [evento('2026-10-25T14:00:00-03:00'), evento('2026-10-25T17:10:00-03:00')];
  assert.deepStrictEqual([Regras.indicioHoraExtra(tarde, {}, false).horas, Regras.indicioHoraExtra(tarde, {}, false).sessoes], [1, 2]);
  // Dia útil: o expediente não conta.
  const noite = [evento('2026-10-20T10:00:00-03:00'), evento('2026-10-20T19:00:00-03:00'), evento('2026-10-20T19:40:00-03:00'), evento('2026-10-20T21:30:00-03:00')];
  const x = Regras.indicioHoraExtra(noite, {}, true);
  // 19:00-19:40 é uma sessão (40 + 30 min) e 21:30 outra (30 min) = 100 min -> 1,75h.
  assert.deepStrictEqual([x.horas, x.sessoes, x.primeiro, x.ultimo], [1.75, 2, '19:00', '21:30']);
  // Só atividade dentro do expediente: sem indício.
  assert.strictEqual(Regras.indicioHoraExtra([evento('2026-10-20T10:00:00-03:00')], {}, true), null);
});

teste('justificativa só com o que é da pessoa: revisão, comentário e PR de outro ficam de fora', () => {
  const itens = [
    { fonte: 'push', repo: 'org/api', texto: 'feature/ABC-1-lote' },
    { fonte: 'revisao', repo: 'org/api', texto: 'XYZ-2 PR de colega' },
    { fonte: 'comentario', repo: 'org/api', texto: 'XYZ-3 discussão' },
    { fonte: 'pr-outro', repo: 'org/api', texto: 'XYZ-4 merge do PR de colega' },
    { fonte: 'revisao', autoria: false, repo: 'org/api', texto: 'XYZ-5' },
  ];
  assert.strictEqual(Regras.montarComentario(itens, { jiraBase: 'https://j/browse/' }), 'https://j/browse/ABC-1');
  // Só colaboração no dia: nada a justificar.
  assert.strictEqual(Regras.montarComentario(itens.slice(1), { jiraBase: 'https://j/browse/' }), '');
  assert.deepStrictEqual(itens.map(Regras.ehAutoria), [true, false, false, false, false]);
});

teste('colaboração pesa menos na hora extra: review isolado vale 0,25h', () => {
  const review = Regras.indicioHoraExtra([evento('2026-10-25T20:19:00-03:00', 'revisao')], {}, false);
  assert.deepStrictEqual([review.horas, review.soColaboracao], [0.25, true]);
  // Duas revisões em 40 min: metade do intervalo (20) + 15 = 35 min -> 0,5h; o mesmo com commits daria 70 min -> 1,25h.
  const duas = [evento('2026-10-20T20:00:00-03:00', 'revisao'), evento('2026-10-20T20:40:00-03:00', 'comentario')];
  assert.strictEqual(Regras.indicioHoraExtra(duas, {}, true).horas, 0.5);
  const commits = [evento('2026-10-20T20:00:00-03:00'), evento('2026-10-20T20:40:00-03:00')];
  assert.strictEqual(Regras.indicioHoraExtra(commits, {}, true).horas, 1.25);
  // Sessão mista (commit + revisão) conta como trabalho próprio.
  const mista = [evento('2026-10-20T20:00:00-03:00', 'revisao'), evento('2026-10-20T20:40:00-03:00')];
  assert.deepStrictEqual([Regras.indicioHoraExtra(mista, {}, true).horas, Regras.indicioHoraExtra(mista, {}, true).soColaboracao], [1.25, false]);
});

teste('hora extra compara com o já lançado em vez de somar por cima', () => {
  const x = { horas: 0.5 };
  assert.strictEqual(Regras.horasComExtra(x, 1, false, 8), 1); // domingo: 1h lançada já cobre o review de 30 min
  assert.strictEqual(Regras.horasComExtra(x, 0, false, 8), 0.5);
  assert.strictEqual(Regras.horasComExtra(x, 8, true, 8), 8.5); // dia útil: jornada + extra
  assert.strictEqual(Regras.horasComExtra(x, 9, true, 8), 9); // já lançou mais que jornada + extra
  const semana = { inicio: '2026-10-25', atividades: [{ atribId: '1' }], celulas: [{ atribId: '1', data: '2026-10-25', minutos: 60, temComentario: true, travado: false, aponId: '7' }] };
  const a = Regras.analisarSemana({ semana, ausencias: [], feriados: new Set(), evidencias: { '2026-10-25': [evento('2026-10-25T20:19:00-03:00')] }, cfg: {}, hoje: '2026-10-26' });
  assert.strictEqual(a.dias[0].extra.coberto, true);
  assert.strictEqual(Regras.montarMudancas(a, { '2026-10-25': 'ok' }).filter((m) => m.tipo === 'extra').length, 0);
});

teste('dia útil passado sem horas e sem GitHub sugere ausência', () => {
  const a = Regras.analisarSemana({ semana: semanaFicticia({}), ausencias: [], feriados: new Set(), evidencias: {}, cfg: {}, hoje: '2026-10-20' });
  assert.strictEqual(a.dias[1].situacao, 'sugerir-ausencia');
});

teste('formulário serializado como o navegador (checkbox, select, textarea, botão clicado)', () => {
  const form = `<form name="f" action="x.do">
    <input type="hidden" name="Salvar_params" value="controller%3Dx">
    <input type="submit" name="button_Salvar" value="Salvar">
    <input type="submit" name="button_Outro" value="Outro">
    <input type="checkbox" name="check_1" value="1" checked>
    <input type="checkbox" name="check_2" value="2">
    <input type="text" name="desabilitado" value="x" disabled>
    <select name="AUST_ID"><option value="7">A</option><option value="14" selected>PJ</option></select>
    <textarea name="DESCRICAO">ol&aacute;</textarea>
  </form>`;
  const pares = serializar(form, 'button_Salvar', { check_2: '2', ADDED: '2;' });
  assert.deepStrictEqual(pares, [
    ['Salvar_params', 'controller%3Dx'],
    ['button_Salvar', 'Salvar'],
    ['check_1', '1'],
    ['AUST_ID', '14'],
    ['DESCRICAO', 'olá'],
    ['check_2', '2'],
    ['ADDED', '2;'],
  ]);
});

teste('HTML malformado do PSOffice: aspas sobrando e ">" dentro de atributo', () => {
  const form = `<form name="form1" action="/x.do">
    <input type="text" autocomplete="off" name="DT_INICIO"" id="DT_INICIO" value="" class="a">
    <textarea name="DESCRICAO" onkeyup="if (this.value.length > 3600) this.value = this.value.substring(0, 3600);" rows=4></textarea>
    <input type="radio" name="HORARIORADIO" value="1" checked onclick="atualizaHorarioText(this)">
    <input type="submit" name="button_Submete" value="Enviar para Aprova&ccedil;&atilde;o">
  </form>`;
  assert.deepStrictEqual(serializar(form, 'button_Submete', { DESCRICAO: 'Consulta médica' }), [
    ['DT_INICIO', ''],
    ['HORARIORADIO', '1'],
    ['button_Submete', 'Enviar para Aprovação'],
    ['DESCRICAO', 'Consulta médica'],
  ]);
});

teste('codificação windows-1252 igual à do navegador', () => {
  assert.strictEqual(codificar1252('Enviar para Aprovação'), 'Enviar+para+Aprova%E7%E3o');
  assert.strictEqual(codificar1252('a/b=c&d'), 'a%2Fb%3Dc%26d');
  assert.strictEqual(codificar1252('“ok” – €'), '%93ok%94+%96+%80');
});

teste('atributos com JSON entre aspas simples', () => {
  const a = atributos(`<input type="text" name='{"data":"2026-10-20T00:00:00-0300","atribId":"1"}' value="9.00" readonly>`);
  assert.strictEqual(JSON.parse(a.name).atribId, '1');
  assert.strictEqual(a.value, '9.00');
  assert.ok('readonly' in a);
});

// ---------- limite de consultas do GitHub ----------

const LIMITE = 'gh: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403)';

teste('ponte para na primeira recusa do GitHub, sem insistir nas outras consultas', async () => {
  require('../extensao/lib/github.js');
  const pedidos = [];
  const recusaNa = (n) => async (caminho) => {
    pedidos.push(caminho);
    if (pedidos.length === n) throw new Error(LIMITE);
    return caminho.startsWith('/search') ? { items: [] } : [];
  };
  let r = await globalThis.GitHub.evidencias({ chamar: recusaNa(1), login: 'eu', inicio: '2026-11-29', fim: '2026-12-05' });
  assert.deepStrictEqual([pedidos.length, r.limitado, r.avisos], [1, true, []]);
  pedidos.length = 0;
  // Recusa nos eventos: a busca de commits nem é tentada.
  r = await globalThis.GitHub.evidencias({ chamar: recusaNa(2), login: 'eu', inicio: '2026-11-29', fim: '2026-12-05' });
  assert.deepStrictEqual([pedidos.length, r.limitado], [2, true]);
  assert.ok(!pedidos.some((p) => p.startsWith('/search/commits')));
});

// Chrome falso: armazenamento em memória e a ponte respondendo o que o teste mandar.
function chromeFalso() {
  const dados = {};
  const pedidos = [];
  const respostas = [];
  globalThis.chrome = {
    storage: {
      local: {
        get: async (k) => (k === null ? Object.assign({}, dados) : Object.fromEntries([].concat(k).map((x) => [x, dados[x]]))),
        set: async (o) => Object.assign(dados, o),
        remove: async (ks) => [].concat(ks).forEach((k) => delete dados[k]),
      },
    },
    runtime: {
      lastError: null,
      sendNativeMessage(_host, msg, cb) {
        pedidos.push(msg);
        const dadosPonte = respostas.shift();
        setTimeout(() => cb({ ok: true, dados: dadosPonte }), 5);
      },
    },
  };
  return { dados, pedidos, respostas };
}

teste('evidências: cache por semana, pausa crescente quando o GitHub recusa e a última leitura completa preservada', async () => {
  const { dados, pedidos, respostas } = chromeFalso();
  require('../extensao/lib/assistente.js');
  const A = globalThis.Assistente;
  const agoraReal = Date.now;
  const t0 = Date.parse('2026-12-02T14:00:00-03:00');
  const em = (min) => (Date.now = () => t0 + min * 60 * 1000);
  const item = (dia, texto) => ({ ts: `${dia}T10:00:00-03:00`, fonte: 'commit', repo: 'org/api', texto });
  const textos = (r) => Object.values(r.porDia).flat().map((i) => i.texto).sort();
  try {
    // Semana atual: lê, e por 10 min usa o que guardou.
    em(0);
    respostas.push({ porDia: { '2026-12-01': [item('2026-12-01', 'ABC-1')] }, avisos: [], login: 'eu' });
    assert.deepStrictEqual(textos(await A.evidencias({}, '2026-11-29', '2026-12-05')), ['ABC-1']);
    em(5);
    await A.evidencias({}, '2026-11-29', '2026-12-05');
    assert.strictEqual(pedidos.length, 1);

    // GitHub recusa: junta o que veio com o guardado, avisa e pausa 5 min.
    em(11);
    respostas.push({ porDia: { '2026-12-02': [item('2026-12-02', 'ABC-2')] }, avisos: [], login: 'eu', limitado: true });
    let r = await A.evidencias({}, '2026-11-29', '2026-12-05');
    assert.deepStrictEqual(textos(r), ['ABC-1', 'ABC-2']);
    assert.match(r.avisos[0], /pausa.*lidas às 14:00.*depois das 14:16/);
    assert.deepStrictEqual([pedidos.length, dados.pausaGithub.nivel], [2, 1]);

    // Durante a pausa, nem pergunta à ponte.
    em(13);
    r = await A.evidencias({}, '2026-11-29', '2026-12-05');
    assert.deepStrictEqual([pedidos.length, textos(r)], [2, ['ABC-1']]);
    assert.match(r.avisos[0], /depois das 14:16/);

    // Nova recusa: a pausa dobra.
    em(17);
    respostas.push({ porDia: {}, avisos: [], login: 'eu', limitado: true });
    r = await A.evidencias({}, '2026-11-29', '2026-12-05');
    assert.match(r.avisos[0], /depois das 14:27/);

    // Falha comum (não é limite) não troca a leitura completa guardada.
    em(28);
    respostas.push({ porDia: {}, avisos: ['gh: Not Found (HTTP 404)'], login: 'eu' });
    r = await A.evidencias({}, '2026-11-29', '2026-12-05');
    assert.deepStrictEqual(textos(r), ['ABC-1']);
    assert.match(r.avisos[1], /Completei com as evidências lidas às 14:00/);
    assert.strictEqual(dados['evid_2026-11-29_2026-12-05'].em, t0);

    // Leitura completa: volta ao normal.
    em(29);
    respostas.push({ porDia: { '2026-12-02': [item('2026-12-02', 'ABC-3')] }, avisos: [], login: 'eu' });
    r = await A.evidencias({}, '2026-11-29', '2026-12-05');
    assert.deepStrictEqual([textos(r), dados.pausaGithub.nivel], [['ABC-3'], 0]);

    // Semana passada vale 12 h; duas pedidas ao mesmo tempo viram uma consulta só.
    respostas.push({ porDia: {}, avisos: [], login: 'eu' });
    const antes = pedidos.length;
    await Promise.all([A.evidencias({}, '2026-11-22', '2026-11-28'), A.evidencias({}, '2026-11-22', '2026-11-28')]);
    em(29 + 3 * 60);
    await A.evidencias({}, '2026-11-22', '2026-11-28');
    assert.strictEqual(pedidos.length, antes + 1);
  } finally {
    Date.now = agoraReal;
    delete globalThis.chrome;
  }
});

(async () => {
  let ok = 0;
  for (const [nome, fn] of testes) {
    await fn();
    ok++;
    console.log(`ok - ${nome}`);
  }
  console.log(`\n${ok} testes passaram.`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
