// Agenda do dia de um profissional: expediente e almoço de cada dia, publicados no site só depois
// de confirmados, e bloqueios pontuais (horário travado para encaixe, consulta, folga de algumas horas).
// Usado pelo barbeiro (a própria agenda, em api/eu.js) e pelo dono (qualquer barbeiro da equipe,
// em api/equipe.js), inclusive para quem não tem login.
const { rest } = require("./supabase");
const { texto } = require("./agenda");
const { diaDaSemana, dataValida, horaValida, hojeBr, somaDias, minutos, sobrepoe } = require("./horarios");
const { erroPublico, UUID } = require("./seguranca");

const cortaHora = (t) => (t ? String(t).slice(0, 5) : null);
const DIAS_SEMANA_MAX = 14;

function formatar(linha) {
  return linha
    ? { inicio: cortaHora(linha.inicio), fim: cortaHora(linha.fim), almocoInicio: cortaHora(linha.almoco_inicio), almocoFim: cortaHora(linha.almoco_fim), confirmadaEm: linha.confirmada_em, origem: linha.origem || null }
    : null;
}

// Padrão da semana (disponibilidade e almoço recorrente) para um dia da semana
function padraoDo(dow, jornadas, almocos) {
  const j = jornadas.find((x) => x.dia_semana === dow);
  const a = almocos.find((x) => x.dia_semana === dow);
  return {
    inicio: j ? cortaHora(j.inicio) : "09:00",
    fim: j ? cortaHora(j.fim) : "18:00",
    almocoInicio: a ? cortaHora(a.inicio) : "",
    almocoFim: a ? cortaHora(a.fim) : "",
    trabalha: jornadas.length ? !!j : true,
  };
}

async function lerPadroes(profissionalId) {
  const [jornadas, almocos] = await Promise.all([
    rest(`disponibilidade?profissional_id=eq.${profissionalId}&select=dia_semana,inicio,fim&order=inicio.asc`),
    rest(`bloqueios?profissional_id=eq.${profissionalId}&tipo=eq.recorrente&select=dia_semana,inicio,fim&order=inicio.asc`),
  ]);
  return { jornadas, almocos };
}

// Um dia: o que está salvo e o padrão da semana
async function agendaDoDia(profissionalId, dia) {
  const [[linha], padroes] = await Promise.all([
    rest(`agenda_dia?profissional_id=eq.${profissionalId}&dia=eq.${dia}&select=inicio,fim,almoco_inicio,almoco_fim,confirmada_em,origem`),
    lerPadroes(profissionalId),
  ]);
  const p = padraoDo(diaDaSemana(dia), padroes.jornadas, padroes.almocos);
  return { dia, agenda: formatar(linha), padrao: { inicio: p.inicio, fim: p.fim, almocoInicio: p.almocoInicio, almocoFim: p.almocoFim, trabalha: p.trabalha } };
}

// Vários dias seguidos (para publicar a semana de uma vez)
async function agendaDaSemana(profissionalId, de, n = 7) {
  n = Math.max(1, Math.min(DIAS_SEMANA_MAX, Number(n) || 7));
  const ate = somaDias(de, n - 1);
  const [linhas, padroes, bloqueios] = await Promise.all([
    rest(`agenda_dia?profissional_id=eq.${profissionalId}&dia=gte.${de}&dia=lte.${ate}&select=dia,inicio,fim,almoco_inicio,almoco_fim,confirmada_em,origem`),
    lerPadroes(profissionalId),
    rest(`bloqueios?profissional_id=eq.${profissionalId}&tipo=eq.pontual&data=gte.${de}&data=lte.${ate}&select=id,data,inicio,fim,motivo&order=data.asc,inicio.asc`),
  ]);
  const porDia = new Map(linhas.map((l) => [l.dia, l]));
  const dias = [];
  for (let i = 0; i < n; i++) {
    const dia = somaDias(de, i);
    const p = padraoDo(diaDaSemana(dia), padroes.jornadas, padroes.almocos);
    dias.push({
      dia,
      agenda: formatar(porDia.get(dia)),
      padrao: p,
      bloqueios: bloqueios.filter((b) => b.data === dia).map((b) => ({ id: b.id, inicio: cortaHora(b.inicio), fim: cortaHora(b.fim), motivo: b.motivo })),
    });
  }
  return { de, ate, dias };
}

// Valida um dia de agenda vindo da tela
function validarDia(d) {
  const dia = String(d.dia || "");
  const inicio = String(d.inicio || "");
  const fim = String(d.fim || "");
  const almocoInicio = String(d.almocoInicio || "");
  const almocoFim = String(d.almocoFim || "");
  if (!dataValida(dia)) throw erroPublico(400, "Data inválida.");
  if (dia < hojeBr()) throw erroPublico(400, "Não dá para mudar a agenda de um dia que já passou.");
  if (dia > somaDias(hojeBr(), 90)) throw erroPublico(400, "Publique a agenda até 90 dias à frente.");
  if (!horaValida(inicio) || !horaValida(fim) || minutos(fim) <= minutos(inicio)) throw erroPublico(400, "Informe o horário de início e de fim do expediente.");
  const temAlmoco = almocoInicio !== "" || almocoFim !== "";
  if (temAlmoco && (!horaValida(almocoInicio) || !horaValida(almocoFim) || minutos(almocoFim) <= minutos(almocoInicio) || minutos(almocoInicio) < minutos(inicio) || minutos(almocoFim) > minutos(fim))) {
    throw erroPublico(400, `O horário de almoço precisa estar dentro do expediente (${dia.split("-").reverse().join("/")}).`);
  }
  return { dia, inicio, fim, almocoInicio: temAlmoco ? almocoInicio : null, almocoFim: temAlmoco ? almocoFim : null };
}

// Salva um dia. confirmar = publica no site. folga = tira o dia do site (sem apagar nada).
async function salvarDia(profissionalId, d, confirmar) {
  if (d.folga === true) {
    const dia = String(d.dia || "");
    if (!dataValida(dia) || dia < hojeBr()) throw erroPublico(400, "Data inválida.");
    await rest(`agenda_dia?profissional_id=eq.${profissionalId}&dia=eq.${dia}`, {
      metodo: "PATCH",
      prefer: "return=minimal",
      corpo: { confirmada_em: null, origem: "dia", atualizada_em: new Date().toISOString() },
    });
    return;
  }
  const v = validarDia(d);
  await rest("agenda_dia?on_conflict=profissional_id,dia", {
    metodo: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    corpo: {
      profissional_id: profissionalId,
      dia: v.dia,
      inicio: v.inicio,
      fim: v.fim,
      almoco_inicio: v.almocoInicio,
      almoco_fim: v.almocoFim,
      confirmada_em: confirmar ? new Date().toISOString() : null,
      origem: "dia",
      atualizada_em: new Date().toISOString(),
    },
  });
}

async function salvarSemana(profissionalId, dias, confirmar) {
  if (!Array.isArray(dias) || !dias.length || dias.length > DIAS_SEMANA_MAX) throw erroPublico(400, "Envie de 1 a 14 dias.");
  // Valida tudo antes de gravar qualquer dia
  dias.forEach((d) => { if (d.folga !== true) validarDia(d); });
  for (const d of dias) await salvarDia(profissionalId, d, confirmar);
}

// Bloqueio pontual: trava um intervalo num dia (o site deixa de oferecer esses horários)
async function criarBloqueio(profissionalId, b) {
  const dia = String(b.dia || "");
  const inicio = String(b.inicio || "");
  const fim = String(b.fim || "");
  if (!dataValida(dia) || dia < hojeBr()) throw erroPublico(400, "Escolha hoje ou um dia futuro.");
  if (!horaValida(inicio) || !horaValida(fim) || minutos(fim) <= minutos(inicio)) throw erroPublico(400, "Informe o início e o fim do bloqueio.");
  const [criado] = await rest("bloqueios", {
    metodo: "POST",
    prefer: "return=representation",
    corpo: { profissional_id: profissionalId, tipo: "pontual", data: dia, inicio, fim, motivo: texto(b.motivo, 80) },
  });
  return { id: criado.id, dia, inicio, fim, motivo: criado.motivo };
}

async function removerBloqueio(profissionalId, id) {
  if (!UUID.test(String(id || ""))) throw erroPublico(400, "Bloqueio inválido.");
  await rest(`bloqueios?id=eq.${id}&profissional_id=eq.${profissionalId}&tipo=eq.pontual`, { metodo: "DELETE", prefer: "return=minimal" });
}

// Muda o horário (e o motivo) de um bloqueio pontual de hoje em diante: o mesmo bloqueio, seja ele criado no
// painel ou vindo de uma migração (tocar nele na agenda em quadro)
async function editarBloqueio(profissionalId, id, b) {
  if (!UUID.test(String(id || ""))) throw erroPublico(400, "Bloqueio inválido.");
  const inicio = String(b.inicio || "");
  const fim = String(b.fim || "");
  if (!horaValida(inicio) || !horaValida(fim) || minutos(fim) <= minutos(inicio)) throw erroPublico(400, "Informe o início e o fim do bloqueio.");
  const corpo = { inicio, fim };
  if (b.motivo !== undefined) corpo.motivo = texto(b.motivo, 80);
  const r = await rest(`bloqueios?id=eq.${id}&profissional_id=eq.${profissionalId}&tipo=eq.pontual&data=gte.${hojeBr()}`, { metodo: "PATCH", prefer: "return=representation", corpo });
  if (!r || !r.length) throw erroPublico(404, "Bloqueio não encontrado (ou de um dia que já passou).");
  return { id: r[0].id, dia: r[0].data, inicio: cortaHora(r[0].inicio), fim: cortaHora(r[0].fim), motivo: r[0].motivo };
}

// ---------- horário padrão da semana e "Sempre aberta" ----------
const MODOS = ["sempre", "semana", "dia"];
const DIAS_ABERTOS = 30; // "Sempre aberta": hoje até +29

// Horário padrão que o barbeiro tem salvo? (uma linha em disponibilidade já basta)
async function temPadrao(profissionalId) {
  return (await rest(`disponibilidade?profissional_id=eq.${profissionalId}&select=id&limit=1`)).length > 0;
}

// Os 7 dias do padrão, de segunda a domingo (dow 1..6, 0). Sem padrão salvo, vem preenchido com a última
// semana publicada do barbeiro (origem "ultima"); sem nada disso, 09:00–18:00 de segunda a sábado (origem "nenhum").
async function lerPadrao(profissionalId) {
  const [base, [p]] = await Promise.all([lerPadraoBase(profissionalId), rest(`profissionais?id=eq.${profissionalId}&select=agenda_sempre`)]);
  return { ...base, agendaSempre: !!(p && p.agenda_sempre) };
}

async function lerPadraoBase(profissionalId) {
  const ordem = [1, 2, 3, 4, 5, 6, 0];
  const { jornadas, almocos } = await lerPadroes(profissionalId);
  if (jornadas.length) {
    return { origem: "padrao", dias: ordem.map((dow) => ({ dow, ...padraoDo(dow, jornadas, almocos) })) };
  }
  const recentes = await rest(`agenda_dia?profissional_id=eq.${profissionalId}&select=dia,inicio,fim,almoco_inicio,almoco_fim,confirmada_em&order=dia.desc&limit=14`);
  const porDow = new Map();
  for (const l of recentes) { const dow = diaDaSemana(l.dia); if (!porDow.has(dow)) porDow.set(dow, l); }
  if (recentes.some((l) => l.confirmada_em)) {
    return {
      origem: "ultima",
      dias: ordem.map((dow) => {
        const l = porDow.get(dow);
        if (!l || !l.confirmada_em) return { dow, trabalha: false, inicio: "09:00", fim: "18:00", almocoInicio: "", almocoFim: "" };
        return { dow, trabalha: true, inicio: cortaHora(l.inicio), fim: cortaHora(l.fim), almocoInicio: cortaHora(l.almoco_inicio) || "", almocoFim: cortaHora(l.almoco_fim) || "" };
      }),
    };
  }
  return { origem: "nenhum", dias: ordem.map((dow) => ({ dow, trabalha: dow !== 0, inicio: "09:00", fim: "18:00", almocoInicio: "", almocoFim: "" })) };
}

// Valida os 7 dias do padrão vindos da tela
function validarPadrao(dias) {
  if (!Array.isArray(dias) || dias.length !== 7) throw erroPublico(400, "Envie os 7 dias da semana.");
  const vistos = new Set();
  const lista = dias.map((d) => {
    const dow = Number(d.dow);
    if (!Number.isInteger(dow) || dow < 0 || dow > 6 || vistos.has(dow)) throw erroPublico(400, "Dia da semana inválido.");
    vistos.add(dow);
    if (d.trabalha !== true) return { dow, trabalha: false };
    const inicio = String(d.inicio || "");
    const fim = String(d.fim || "");
    const ai = String(d.almocoInicio || "");
    const af = String(d.almocoFim || "");
    if (!horaValida(inicio) || !horaValida(fim) || minutos(fim) <= minutos(inicio)) throw erroPublico(400, "Informe o início e o fim do expediente de cada dia de trabalho.");
    const temAlmoco = ai !== "" || af !== "";
    if (temAlmoco && (!horaValida(ai) || !horaValida(af) || minutos(af) <= minutos(ai) || minutos(ai) < minutos(inicio) || minutos(af) > minutos(fim))) {
      throw erroPublico(400, "O almoço precisa estar dentro do expediente.");
    }
    return { dow, trabalha: true, inicio, fim, almocoInicio: temAlmoco ? ai : null, almocoFim: temAlmoco ? af : null };
  });
  if (!lista.some((d) => d.trabalha)) throw erroPublico(400, "Marque pelo menos um dia de trabalho.");
  return lista;
}

// Grava o horário padrão: o expediente em disponibilidade e o almoço como bloqueio que se repete toda semana
// (só os que o painel criou: bloqueios vindos de migração têm "externo" e não são tocados)
async function salvarPadrao(profissionalId, dias) {
  const lista = validarPadrao(dias);
  await rest(`disponibilidade?profissional_id=eq.${profissionalId}`, { metodo: "DELETE", prefer: "return=minimal" });
  await rest(`bloqueios?profissional_id=eq.${profissionalId}&tipo=eq.recorrente&externo=is.null`, { metodo: "DELETE", prefer: "return=minimal" });
  const trabalho = lista.filter((d) => d.trabalha);
  await rest("disponibilidade", { metodo: "POST", prefer: "return=minimal", corpo: trabalho.map((d) => ({ profissional_id: profissionalId, dia_semana: d.dow, inicio: d.inicio, fim: d.fim })) });
  const almocos = trabalho.filter((d) => d.almocoInicio);
  if (almocos.length) {
    await rest("bloqueios", { metodo: "POST", prefer: "return=minimal", corpo: almocos.map((d) => ({ profissional_id: profissionalId, tipo: "recorrente", dia_semana: d.dow, inicio: d.almocoInicio, fim: d.almocoFim, motivo: "Almoço" })) });
  }
}

// "Sempre aberta": publica, de hoje até +29, os dias de trabalho do padrão que ainda NÃO têm linha na agenda.
// Nunca sobrescreve: folga e ajuste manual do dia ficam como estão. Devolve quantos dias abriu.
async function abrirAgenda(profissionalId, hoje = hojeBr()) {
  const { jornadas, almocos } = await lerPadroes(profissionalId);
  if (!jornadas.length) return { abertos: 0, semPadrao: true };
  const ate = somaDias(hoje, DIAS_ABERTOS - 1);
  const existentes = await rest(`agenda_dia?profissional_id=eq.${profissionalId}&dia=gte.${hoje}&dia=lte.${ate}&select=dia`);
  const tem = new Set(existentes.map((l) => l.dia));
  const agora = new Date().toISOString();
  const novos = [];
  for (let i = 0; i < DIAS_ABERTOS; i++) {
    const dia = somaDias(hoje, i);
    if (tem.has(dia)) continue;
    const p = padraoDo(diaDaSemana(dia), jornadas, almocos);
    if (!p.trabalha) continue;
    novos.push({ profissional_id: profissionalId, dia, inicio: p.inicio, fim: p.fim, almoco_inicio: p.almocoInicio || null, almoco_fim: p.almocoFim || null, confirmada_em: agora, origem: "sempre", atualizada_em: agora });
  }
  if (novos.length) {
    // ignore-duplicates: se alguém publicar o mesmo dia ao mesmo tempo, vale o que já estava lá
    await rest("agenda_dia?on_conflict=profissional_id,dia", { metodo: "POST", prefer: "resolution=ignore-duplicates,return=minimal", corpo: novos });
  }
  return { abertos: novos.length, semPadrao: false };
}

// Abre a agenda de todos os barbeiros ativos de uma barbearia. semPadrao = nomes de quem não tem horário padrão.
async function abrirAgendaDaBarbearia(barbeariaId, hoje = hojeBr()) {
  const profs = await rest(`profissionais?barbearia_id=eq.${barbeariaId}&ativo=eq.true&select=id,nome&order=criado_em.asc`);
  let abertos = 0;
  const semPadrao = [];
  for (const p of profs) {
    const r = await abrirAgenda(p.id, hoje);
    abertos += r.abertos;
    if (r.semPadrao) semPadrao.push(p.nome);
  }
  return { abertos, semPadrao };
}

// Todo dia, no agendador: as barbearias em "Sempre aberta" renovam os 30 dias. Um erro numa barbearia não para as outras.
// Fase 42: renova quem está com "agenda_sempre" ligada (cada barbeiro escolhe) e, por compatibilidade, os barbeiros
// de barbearias que já estavam em "sempre" (fase 41). Só preenche dias sem linha, com origem "sempre".
async function abrirAgendasDeTodas(hoje = hojeBr()) {
  const lojas = await rest("barbearias?agenda_publicacao=eq.sempre&select=id");
  const ids = new Set((await rest("profissionais?agenda_sempre=eq.true&ativo=eq.true&select=id")).map((p) => p.id));
  for (const b of lojas) (await rest(`profissionais?barbearia_id=eq.${b.id}&ativo=eq.true&select=id`)).forEach((p) => ids.add(p.id));
  let abertos = 0;
  let falhas = 0;
  for (const id of ids) {
    try { abertos += (await abrirAgenda(id, hoje)).abertos; } catch (e) { falhas++; console.error("abrir agenda:", e.message); }
  }
  return { barbearias: lojas.length, profissionais: ids.size, abertos, falhas };
}

async function modoDaBarbearia(barbeariaId) {
  const [b] = await rest(`barbearias?id=eq.${barbeariaId}&select=agenda_publicacao`);
  return b ? b.agenda_publicacao : "semana";
}

// O dono escolhe como a agenda aparece no site. "sempre" já abre os 30 dias na hora.
async function escolherModo(barbeariaId, modo) {
  if (!MODOS.includes(modo)) throw erroPublico(400, "Escolha uma das três opções.");
  await rest(`barbearias?id=eq.${barbeariaId}`, { metodo: "PATCH", prefer: "return=minimal", corpo: { agenda_publicacao: modo } });
  return modo === "sempre" ? { modo, ...(await abrirAgendaDaBarbearia(barbeariaId)) } : { modo, abertos: 0, semPadrao: [] };
}

// Salva o padrão de um barbeiro e, se a barbearia está em "Sempre aberta", já abre os dias que faltam
async function salvarPadraoDoBarbeiro(profissionalId, barbeariaId, dias) {
  await salvarPadrao(profissionalId, dias);
  const modo = await modoDaBarbearia(barbeariaId);
  const abertos = modo === "sempre" ? (await abrirAgenda(profissionalId)).abertos : 0;
  return { ...(await lerPadrao(profissionalId)), modo, abertos };
}

// ---------- horário com validade (fase 42) ----------
// O dono (ou o barbeiro) configura o horário e escolhe até quando vale: sempre, o mês, a semana ou só um dia.
// Regra: vale o que foi publicado por último, menos os dias mudados um a um (origem "dia").
const ESCOPOS = ["sempre", "mes", "semana", "dia"];
const ATE_DIAS = 90;

const resumoDe = (inicio, fim) => `${cortaHora(inicio)}–${cortaHora(fim)}`;
const resumoLinha = (l) => (l && l.confirmada_em ? resumoDe(l.inicio, l.fim) : "folga");
const almocoDe = (inicio, fim) => (inicio && fim ? `${cortaHora(inicio)}–${cortaHora(fim)}` : "");
const assinaturaLinha = (l) => (l && l.confirmada_em ? `${resumoLinha(l)}|${almocoDe(l.almoco_inicio, l.almoco_fim)}` : "folga");
const assinaturaNovo = (n) => (n.trabalha ? `${resumoDe(n.inicio, n.fim)}|${almocoDe(n.almocoInicio, n.almocoFim)}` : "folga");

// Primeiro e último dia de cada escopo (sem passado, no máximo até hoje+90)
function periodoDe(escopo, de, hoje) {
  let ini;
  let fim;
  if (escopo === "sempre") {
    ini = hoje;
    fim = somaDias(hoje, DIAS_ABERTOS - 1);
  } else if (escopo === "semana") {
    const base = String(de || "");
    if (!dataValida(base)) throw erroPublico(400, "Escolha a semana.");
    ini = somaDias(base, -((diaDaSemana(base) + 6) % 7));
    fim = somaDias(ini, 6);
  } else {
    const m = String(de || "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(m) || !dataValida(`${m}-01`)) throw erroPublico(400, "Escolha o mês.");
    const [y, mm] = m.split("-").map(Number);
    const [hy, hm] = hoje.split("-").map(Number);
    const distancia = y * 12 + mm - (hy * 12 + hm);
    if (distancia < 0 || distancia > 2) throw erroPublico(400, "Escolha o mês atual ou um dos 2 seguintes.");
    ini = `${m}-01`;
    fim = somaDias(mm === 12 ? `${y + 1}-01-01` : `${y}-${String(mm + 1).padStart(2, "0")}-01`, -1);
  }
  if (ini < hoje) ini = hoje;
  if (fim > somaDias(hoje, ATE_DIAS)) fim = somaDias(hoje, ATE_DIAS);
  if (fim < ini) throw erroPublico(400, "Esse período já passou ou está longe demais (publique até 90 dias à frente).");
  return { ini, fim };
}

// Aplica o horário num período. simular: true só calcula o que mudaria (nada é gravado).
//   escopo "sempre" | "mes" | "semana": dias = os 7 dias da semana (como no horário padrão), de = data do mês/semana;
//   escopo "dia": dia = { dia, folga | inicio, fim, almocoInicio, almocoFim }.
async function aplicarHorario(profissionalId, o, hoje = hojeBr()) {
  const escopo = String(o.escopo || "");
  if (!ESCOPOS.includes(escopo)) throw erroPublico(400, "Escolha até quando o horário vale.");
  const trocar = o.trocarAjustes === true;
  const simular = o.simular === true;
  let ini;
  let fim;
  let porDia;
  let lista = null;
  if (escopo === "dia") {
    const d = o.dia || {};
    const dia = String(d.dia || "");
    if (!dataValida(dia) || dia < hoje) throw erroPublico(400, "Escolha hoje ou um dia futuro.");
    if (dia > somaDias(hoje, ATE_DIAS)) throw erroPublico(400, "Publique a agenda até 90 dias à frente.");
    let novo = { trabalha: false };
    if (d.folga !== true) {
      const v = validarDia(d);
      novo = { trabalha: true, inicio: v.inicio, fim: v.fim, almocoInicio: v.almocoInicio, almocoFim: v.almocoFim };
    }
    ini = fim = dia;
    porDia = () => novo;
  } else {
    lista = validarPadrao(o.dias);
    const porDow = new Map(lista.map((d) => [d.dow, d]));
    ({ ini, fim } = periodoDe(escopo, o.de, hoje));
    porDia = (dia) => {
      const x = porDow.get(diaDaSemana(dia));
      return x.trabalha ? { trabalha: true, inicio: x.inicio, fim: x.fim, almocoInicio: x.almocoInicio, almocoFim: x.almocoFim } : { trabalha: false };
    };
  }

  const existentes = await rest(`agenda_dia?profissional_id=eq.${profissionalId}&dia=gte.${ini}&dia=lte.${fim}&select=dia,inicio,fim,almoco_inicio,almoco_fim,confirmada_em,origem`);
  const deCada = new Map(existentes.map((l) => [l.dia, l]));
  const agora = new Date().toISOString();
  const linhas = [];
  const mudam = [];
  const mantidos = [];
  const candidatos = new Map();
  let abertos = 0;
  let folgas = 0;
  for (let dia = ini; dia <= fim; dia = somaDias(dia, 1)) {
    const n = porDia(dia);
    const ex = deCada.get(dia);
    if (ex && ex.origem === "dia" && !trocar && escopo !== "dia") {
      mantidos.push({ dia, resumo: resumoLinha(ex) });
      continue;
    }
    if (n.trabalha) abertos++;
    else folgas++;
    if (!ex && !n.trabalha && escopo !== "dia") continue; // sem linha já é "fora do site"
    if (ex && assinaturaLinha(ex) !== assinaturaNovo(n)) {
      let antes = resumoLinha(ex);
      let depois = n.trabalha ? resumoDe(n.inicio, n.fim) : "folga";
      if (antes === depois) {
        // só o almoço mudou
        antes += ex.almoco_inicio ? ` (almoço ${almocoDe(ex.almoco_inicio, ex.almoco_fim)})` : " (sem almoço)";
        depois += n.almocoInicio ? ` (almoço ${almocoDe(n.almocoInicio, n.almocoFim)})` : " (sem almoço)";
      }
      mudam.push({ dia, antes, depois });
      candidatos.set(dia, n);
    } else if (!ex && escopo === "dia") {
      candidatos.set(dia, n);
    }
    linhas.push({
      profissional_id: profissionalId,
      dia,
      inicio: n.trabalha ? n.inicio : ex ? cortaHora(ex.inicio) : "09:00",
      fim: n.trabalha ? n.fim : ex ? cortaHora(ex.fim) : "18:00",
      almoco_inicio: n.trabalha ? n.almocoInicio || null : ex ? cortaHora(ex.almoco_inicio) : null,
      almoco_fim: n.trabalha ? n.almocoFim || null : ex ? cortaHora(ex.almoco_fim) : null,
      confirmada_em: n.trabalha ? agora : null,
      origem: escopo,
      atualizada_em: agora,
    });
  }

  // Clientes marcados que não cabem no dia novo (folga, fora do expediente ou no almoço)
  const foraDoHorario = [];
  if (candidatos.size) {
    const dias = [...candidatos.keys()].join(",");
    const pedidos = await rest(`pedidos?profissional_id=eq.${profissionalId}&dia=in.(${dias})&status=in.(pendente,confirmado,avulso)&simulado=eq.false&select=id,codigo,dia,horario,duracao_min,cliente,servico,profissional,status,serie_id,clientes(telefone)&order=dia.asc,horario.asc`);
    for (const p of pedidos) {
      const n = candidatos.get(p.dia);
      const ini2 = minutos(String(p.horario).slice(0, 5));
      const fim2 = ini2 + (Number(p.duracao_min) || 30);
      const fora = !n.trabalha || ini2 < minutos(n.inicio) || fim2 > minutos(n.fim) || (n.almocoInicio && sobrepoe(ini2, fim2, minutos(n.almocoInicio), minutos(n.almocoFim)));
      if (fora) foraDoHorario.push({ id: p.id, codigo: p.codigo, dia: p.dia, horario: String(p.horario).slice(0, 5), duracao_min: p.duracao_min, cliente: p.cliente, servico: p.servico, profissional: p.profissional, profissional_id: profissionalId, status: p.status, serie_id: p.serie_id || null, clientes: p.clientes || null });
    }
  }

  if (!simular) {
    if (escopo === "sempre") await salvarPadrao(profissionalId, o.dias);
    if (linhas.length) await rest("agenda_dia?on_conflict=profissional_id,dia", { metodo: "POST", prefer: "resolution=merge-duplicates,return=minimal", corpo: linhas });
    if (escopo === "sempre") await rest(`profissionais?id=eq.${profissionalId}`, { metodo: "PATCH", prefer: "return=minimal", corpo: { agenda_sempre: true } });
  }
  return { escopo, simulado: simular, de: ini, ate: fim, abertos, folgas, mudam, mantidos, foraDoHorario };
}

// Desliga a renovação automática; os dias que já estão abertos continuam
async function pararDeAbrir(profissionalId) {
  await rest(`profissionais?id=eq.${profissionalId}`, { metodo: "PATCH", prefer: "return=minimal", corpo: { agenda_sempre: false } });
  return { ok: true, agendaSempre: false };
}

// "Voltar ao horário de sempre": regrava um dia mudado a mão com o horário padrão (origem "sempre")
async function voltarAoPadrao(profissionalId, dia, hoje = hojeBr()) {
  dia = String(dia || "");
  if (!dataValida(dia) || dia < hoje) throw erroPublico(400, "Escolha hoje ou um dia futuro.");
  const { jornadas, almocos } = await lerPadroes(profissionalId);
  if (!jornadas.length) throw erroPublico(400, "Salve primeiro o horário de sempre deste barbeiro.");
  const p = padraoDo(diaDaSemana(dia), jornadas, almocos);
  const agora = new Date().toISOString();
  await rest("agenda_dia?on_conflict=profissional_id,dia", {
    metodo: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    corpo: {
      profissional_id: profissionalId,
      dia,
      inicio: p.inicio,
      fim: p.fim,
      almoco_inicio: p.trabalha ? p.almocoInicio || null : null,
      almoco_fim: p.trabalha ? p.almocoFim || null : null,
      confirmada_em: p.trabalha ? agora : null,
      origem: "sempre",
      atualizada_em: agora,
    },
  });
  return { ok: true, dia, resumo: p.trabalha ? resumoDe(p.inicio, p.fim) : "folga" };
}

// Cobertura da agenda no site: quem renova sozinho e até quando há dia publicado (de hoje em diante)
async function coberturaDe(ids, hoje = hojeBr()) {
  const saida = {};
  if (!ids.length) return saida;
  const lista = ids.join(",");
  const [profs, dias, padroes] = await Promise.all([
    rest(`profissionais?id=in.(${lista})&select=id,agenda_sempre`),
    rest(`agenda_dia?profissional_id=in.(${lista})&dia=gte.${hoje}&confirmada_em=not.is.null&select=profissional_id,dia&order=dia.desc&limit=3000`),
    rest(`disponibilidade?profissional_id=in.(${lista})&select=profissional_id`),
  ]);
  const comPadrao = new Set(padroes.map((x) => x.profissional_id));
  for (const id of ids) saida[id] = { agendaSempre: false, publicadoAte: null, temPadrao: comPadrao.has(id) };
  for (const p of profs) if (saida[p.id]) saida[p.id].agendaSempre = !!p.agenda_sempre;
  for (const d of dias) if (saida[d.profissional_id] && (!saida[d.profissional_id].publicadoAte || d.dia > saida[d.profissional_id].publicadoAte)) saida[d.profissional_id].publicadoAte = d.dia;
  return saida;
}

module.exports = { agendaDoDia, agendaDaSemana, salvarDia, salvarSemana, criarBloqueio, removerBloqueio, editarBloqueio, validarDia, temPadrao, lerPadrao, salvarPadrao, salvarPadraoDoBarbeiro, abrirAgenda, abrirAgendaDaBarbearia, abrirAgendasDeTodas, escolherModo, modoDaBarbearia, MODOS, ESCOPOS, aplicarHorario, pararDeAbrir, voltarAoPadrao, coberturaDe };
