// Junta PSOffice + GitHub + feriados numa análise da semana. Usado pelo painel e pelos lembretes.
(function (raiz) {
  'use strict';

  const R = raiz.Regras;

  function hojeLocal() {
    return R.dataLocal(Date.now());
  }

  const PONTE = 'br.com.ideen.assistente_horas';
  const INSTALAR_PONTE = 'Instale a ponte local do GitHub: node extensao/ponte/instalar.js --usuario <sua-conta-do-gh>';

  // Pergunta à ponte local (extensao/ponte/ponte.js), que lê o GitHub com o `gh` já autenticado.
  // Só existe no service worker e nas páginas da extensão (não no painel).
  function pedirPonte(msg) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendNativeMessage(PONTE, msg, (r) => {
        if (chrome.runtime.lastError) {
          const original = chrome.runtime.lastError.message;
          return reject(new Error(/not found/i.test(original) ? `${INSTALAR_PONTE} (${original})` : `Ponte local: ${original}`));
        }
        if (!r || !r.ok) return reject(new Error(`Ponte local: ${r ? r.erro : 'sem resposta'}`));
        resolve(r.dados);
      });
    });
  }

  // ---------- evidências do GitHub, com cache e pausa quando o GitHub pede ----------
  // A conta do `gh` é a mesma de outras ferramentas da pessoa, e a busca do GitHub tem limite por minuto.
  // Por isso: semana atual guardada por 10 min, semanas passadas por 12 h; a última leitura completa
  // nunca é trocada por uma parcial; e, se o GitHub pedir uma pausa, a extensão para de perguntar.
  const MIN = 60 * 1000;
  const VALIDADE_SEMANA_ATUAL = 10 * MIN;
  const VALIDADE_SEMANA_PASSADA = 12 * 60 * MIN; // commits de PRs mesclados depois ainda aparecem no dia seguinte
  const VALIDADE_INCOMPLETA = 2 * MIN;
  const PAUSAS = [5, 10, 20, 30]; // minutos sem consultar após cada limite seguido do GitHub
  const SEMANAS_GUARDADAS = 20;
  const emAndamento = new Map(); // a mesma semana pedida duas vezes ao mesmo tempo vira uma consulta só

  // "às 14:32" (hoje) ou "em 01/12 às 14:32".
  function quando(ts) {
    const dia = R.dataLocal(ts);
    return `${dia === hojeLocal() ? '' : `em ${R.paraBr(dia).slice(0, 5)} `}às ${R.horaLocal(ts)}`;
  }

  // União das evidências de duas leituras, sem repetir item.
  function juntar(a, b) {
    const porDia = {};
    for (const origem of [a, b]) {
      for (const [dia, itens] of Object.entries(origem || {})) {
        const lista = (porDia[dia] = porDia[dia] || []);
        for (const it of itens) {
          if (!lista.some((x) => x.ts === it.ts && x.fonte === it.fonte && x.repo === it.repo && x.texto === it.texto)) lista.push(it);
        }
      }
    }
    for (const lista of Object.values(porDia)) lista.sort((x, y) => x.ts.localeCompare(y.ts));
    return porDia;
  }

  async function guardar(chave, valor) {
    await chrome.storage.local.set({ [chave]: valor });
    const tudo = await chrome.storage.local.get(null);
    const antigas = Object.keys(tudo)
      .filter((k) => k.startsWith('evid_'))
      .sort((a, b) => tudo[b].em - tudo[a].em)
      .slice(SEMANAS_GUARDADAS);
    if (antigas.length) await chrome.storage.local.remove(antigas);
  }

  async function lerEvidencias(inicio, fim) {
    const chave = `evid_${inicio}_${fim}`;
    const agora = Date.now();
    const salvo = await chrome.storage.local.get([chave, 'pausaGithub']);
    const cache = salvo[chave];
    const pausa = salvo.pausaGithub || { ate: 0, nivel: 0 };
    const validade = !cache ? 0 : !cache.completo ? VALIDADE_INCOMPLETA : fim < hojeLocal() ? VALIDADE_SEMANA_PASSADA : VALIDADE_SEMANA_ATUAL;
    if (cache && agora - cache.em < validade) return cache.dados;

    const doCache = cache ? `Mostrando as evidências lidas ${quando(cache.em)}` : 'Até lá, as sugestões ficam sem evidências';
    const comCache = (porDia, avisos) => ({ porDia: porDia || {}, login: cache && cache.dados.login, avisos });
    const avisoPausa = (ate) => `O GitHub pediu uma pausa nas consultas da sua conta. ${doCache}; tento de novo depois das ${R.horaLocal(ate)}.`;
    if (agora < pausa.ate) return comCache(cache && cache.dados.porDia, [avisoPausa(pausa.ate)]);

    let r;
    try {
      r = await pedirPonte({ tipo: 'evidencias', inicio, fim });
    } catch (e) {
      return comCache(cache && cache.dados.porDia, [cache ? `${e.message}. ${doCache}.` : e.message]);
    }

    if (r.limitado) {
      // Pausa crescente enquanto o GitHub continuar recusando; junta o que veio antes do limite com o que já estava salvo.
      const nivel = Math.min(pausa.nivel + 1, PAUSAS.length);
      const ate = agora + PAUSAS[nivel - 1] * MIN;
      await chrome.storage.local.set({ pausaGithub: { ate, nivel } });
      return Object.assign(comCache(juntar(cache && cache.dados.porDia, r.porDia), [avisoPausa(ate), ...r.avisos]), { login: r.login });
    }
    const completo = !r.avisos.length;
    if (completo && pausa.nivel) await chrome.storage.local.set({ pausaGithub: { ate: 0, nivel: 0 } });
    if (!completo && cache && cache.completo) {
      // Falha parcial (ex.: rede): completa com a última leitura completa, sem trocá-la.
      return Object.assign(comCache(juntar(cache.dados.porDia, r.porDia), [...r.avisos, `Completei com as evidências lidas ${quando(cache.em)}.`]), { login: r.login });
    }
    await guardar(chave, { em: agora, completo, dados: r });
    return r;
  }

  function evidencias(cfg, inicio, fim) {
    const chave = `${inicio}_${fim}`;
    if (!emAndamento.has(chave)) emAndamento.set(chave, lerEvidencias(inicio, fim).finally(() => emAndamento.delete(chave)));
    return emAndamento.get(chave);
  }

  /**
   * Analisa a semana que contém `iso`. `remoto` permite que o painel peça evidências e
   * feriados ao service worker (GitHub e BrasilAPI são chamados de lá, sem CORS).
   */
  async function analisar(cliente, iso, remoto) {
    const cfg = await raiz.Config.ler();
    const semana = await cliente.lerSemana(iso);
    const fim = R.somarDias(semana.inicio, 6);
    const anos = [semana.inicio.slice(0, 4), fim.slice(0, 4)];
    const [aus, feriados, evid] = await Promise.all([
      cliente.lerAusencias(),
      remoto ? remoto.feriados(anos).then((l) => new Set(l)) : raiz.Config.feriados(anos, cfg),
      remoto ? remoto.evidencias(semana.inicio, fim) : evidencias(cfg, semana.inicio, fim),
    ]);
    const analise = R.analisarSemana({ semana, ausencias: aus.ausencias, feriados, evidencias: evid.porDia, cfg, hoje: hojeLocal() });
    return { cfg, semana, ausencias: aus, feriados, evid, analise };
  }

  // Atividades da semana anterior com apontamento (volta até 4 semanas, para cobrir férias).
  async function atividadesAnteriores(cliente, iso) {
    for (let n = 1; n <= 4; n++) {
      const s = await cliente.lerSemana(R.somarDias(R.inicioDaSemana(iso), -7 * n));
      if (s.atividades.length) return s.atividades.map((a) => a.atribId);
    }
    return [];
  }

  // Se a semana começou sem atividades, repete as da semana anterior.
  async function garantirAtividades(cliente, iso) {
    const semana = await cliente.lerSemana(iso);
    if (semana.atividades.length) return null;
    const ids = await atividadesAnteriores(cliente, iso);
    if (!ids.length) return null;
    return cliente.selecionarAtividades(iso, ids);
  }

  raiz.Assistente = { hojeLocal, pedirPonte, evidencias, analisar, atividadesAnteriores, garantirAtividades };
})(typeof globalThis !== 'undefined' ? globalThis : this);
