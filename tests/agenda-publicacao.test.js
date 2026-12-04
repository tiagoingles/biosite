// "Agenda no site": horário padrão de cada barbeiro, "Sempre aberta" (30 dias à frente, sem sobrescrever)
// e a escolha do dono entre sempre aberta, por semana e por dia.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const A = require("./ajuda");
const { UUIDS } = A;
const { diaDaSemana } = require("../lib/horarios");
const agenda = require("../lib/agenda-dia");
const eu = require("../api/eu");
const equipe = require("../api/equipe");

// Banco falso com estado: as linhas de agenda_dia, disponibilidade e bloqueios mudam conforme as chamadas
function bancoFalso({ modo = "semana", disp = [], agendaDia = [], bloqueios = [], sempre = [], pedidos = [] } = {}) {
  const banco = { modo, disp: [...disp], agendaDia: [...agendaDia], bloqueios: [...bloqueios], barbeariaPatch: [], sempre: [...sempre], pedidos: [...pedidos] };
  const lista = (u) => (u.includes("barbearia_id=eq.") ? [{ id: UUIDS.bruno, nome: "Bruno" }, { id: UUIDS.rafael, nome: "Rafael" }] : []);
  const rotas = [
    ...A.rotasDeConta(),
    {
      padrao: /\/rest\/v1\/barbearias/,
      resposta: (u, o, corpo) => {
        if (o.method === "PATCH") { banco.barbeariaPatch.push(corpo); banco.modo = corpo.agenda_publicacao || banco.modo; return { status: 204 }; }
        if (u.includes("agenda_publicacao=eq.sempre")) return { corpo: banco.modo === "sempre" ? [{ id: UUIDS.barbearia }] : [] };
        return { corpo: [{ id: UUIDS.barbearia, slug: "x", nome: "X", agenda_publicacao: banco.modo }] };
      },
    },
    { padrao: /\/rest\/v1\/profissionais\?barbearia_id/, resposta: (u) => ({ corpo: lista(u) }) },
    {
      padrao: /\/rest\/v1\/profissionais\?agenda_sempre=eq\.true/,
      resposta: () => ({ corpo: banco.sempre.map((id) => ({ id })) }),
    },
    {
      padrao: /\/rest\/v1\/profissionais\?id=in\./,
      resposta: (u) => ({ corpo: [UUIDS.bruno, UUIDS.rafael].filter((id) => u.includes(id)).map((id) => ({ id, agenda_sempre: banco.sempre.includes(id) })) }),
    },
    {
      padrao: /\/rest\/v1\/profissionais\?id=eq\./,
      resposta: (u, o, corpo) => {
        const id = u.includes(UUIDS.rafael) ? UUIDS.rafael : UUIDS.bruno;
        if (o.method === "PATCH") {
          if (corpo.agenda_sempre === true && !banco.sempre.includes(id)) banco.sempre.push(id);
          if (corpo.agenda_sempre === false) banco.sempre = banco.sempre.filter((x) => x !== id);
          return { status: 204 };
        }
        return { corpo: [{ id, nome: "Fulano", perfil_user_id: null, agenda_sempre: banco.sempre.includes(id) }] };
      },
    },
    {
      padrao: /\/rest\/v1\/pedidos/,
      resposta: (u) => {
        const dias = ((u.match(/dia=in\.\(([^)]*)\)/) || [])[1] || "").split(",").filter(Boolean);
        return { corpo: banco.pedidos.filter((p) => u.includes(`profissional_id=eq.${p.profissional_id}`) && (!dias.length || dias.includes(p.dia))) };
      },
    },
    {
      padrao: /\/rest\/v1\/disponibilidade/,
      resposta: (u, o, corpo) => {
        const id = (u.match(/profissional_id=eq\.([0-9a-f-]+)/) || [])[1];
        if (o.method === "DELETE") { banco.disp = banco.disp.filter((d) => d.profissional_id !== id); return { status: 204 }; }
        if (o.method === "POST") { banco.disp.push(...corpo); return { status: 201 }; }
        return { corpo: banco.disp.filter((d) => d.profissional_id === id).map((d, i) => ({ id: "d" + i, ...d })) };
      },
    },
    {
      padrao: /\/rest\/v1\/bloqueios/,
      resposta: (u, o, corpo) => {
        const id = (u.match(/profissional_id=eq\.([0-9a-f-]+)/) || [])[1];
        if (o.method === "DELETE") { banco.bloqueios = banco.bloqueios.filter((b) => !(b.profissional_id === id && b.tipo === "recorrente" && !b.externo)); return { status: 204 }; }
        if (o.method === "POST") { banco.bloqueios.push(...corpo); return { status: 201 }; }
        return { corpo: banco.bloqueios.filter((b) => b.profissional_id === id && (!u.includes("tipo=eq.recorrente") || b.tipo === "recorrente")) };
      },
    },
    {
      padrao: /\/rest\/v1\/agenda_dia/,
      resposta: (u, o, corpo) => {
        const id = (u.match(/profissional_id=eq\.([0-9a-f-]+)/) || [])[1];
        if (o.method === "POST") {
          const mescla = String((o.headers || {}).Prefer || "").includes("merge-duplicates");
          for (const n of Array.isArray(corpo) ? corpo : [corpo]) {
            const i = banco.agendaDia.findIndex((l) => l.profissional_id === n.profissional_id && l.dia === n.dia);
            if (i < 0) banco.agendaDia.push(n);
            else if (mescla) banco.agendaDia[i] = { ...banco.agendaDia[i], ...n };
          }
          return { status: 201 };
        }
        if (o.method === "PATCH") {
          const dia = (u.match(/dia=eq\.([\d-]+)/) || [])[1];
          banco.agendaDia.filter((l) => l.profissional_id === id && l.dia === dia).forEach((l) => Object.assign(l, corpo));
          return { status: 204 };
        }
        const de = (u.match(/dia=gte\.([\d-]+)/) || [])[1];
        const ate = (u.match(/dia=lte\.([\d-]+)/) || [])[1];
        const doProf = id ? (x) => x.profissional_id === id : (x) => u.includes(x.profissional_id);
        let l = banco.agendaDia.filter((x) => doProf(x) && (!de || x.dia >= de) && (!ate || x.dia <= ate) && (!u.includes("confirmada_em=not.is.null") || x.confirmada_em));
        if (u.includes("order=dia.desc")) l = [...l].sort((a, b) => (a.dia < b.dia ? 1 : -1)).slice(0, 14);
        return { corpo: l };
      },
    },
  ];
  banco.chamadas = A.instalarFetch(rotas);
  return banco;
}

const SEMANA = (extra = {}) => [1, 2, 3, 4, 5, 6, 0].map((dow) => ({ dow, trabalha: dow !== 0, inicio: "09:00", fim: "18:00", almocoInicio: "12:00", almocoFim: "13:00", ...(extra[dow] || {}) }));

test("a migração cria agenda_publicacao com 'semana' como padrão e só os 3 valores", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase", "fase41-agenda-publicacao.sql"), "utf8");
  assert.match(sql, /agenda_publicacao text not null default 'semana'/);
  assert.match(sql, /check \(agenda_publicacao in \('sempre','semana','dia'\)\)/);
});

test("horário padrão: grava a jornada de cada dia de trabalho e o almoço como bloqueio recorrente", async () => {
  const b = bancoFalso();
  await agenda.salvarPadrao(UUIDS.bruno, SEMANA({ 6: { inicio: "08:00", fim: "14:00", almocoInicio: "", almocoFim: "" } }));
  assert.equal(b.disp.length, 6, "domingo é folga: sem linha");
  assert.ok(!b.disp.some((d) => d.dia_semana === 0));
  assert.equal(b.disp.find((d) => d.dia_semana === 6).fim, "14:00");
  assert.equal(b.bloqueios.length, 5, "sábado sem almoço");
  assert.ok(b.bloqueios.every((x) => x.tipo === "recorrente" && x.inicio === "12:00" && x.fim === "13:00"));
});

test("horário padrão: salvar de novo substitui o anterior e não apaga bloqueios de migração", async () => {
  const b = bancoFalso({ bloqueios: [{ profissional_id: UUIDS.bruno, tipo: "recorrente", dia_semana: 2, inicio: "15:00", fim: "16:00", externo: "booksy" }] });
  await agenda.salvarPadrao(UUIDS.bruno, SEMANA());
  await agenda.salvarPadrao(UUIDS.bruno, SEMANA({ 1: { trabalha: false } }));
  assert.equal(b.disp.length, 5);
  assert.equal(b.bloqueios.filter((x) => !x.externo).length, 5);
  assert.equal(b.bloqueios.filter((x) => x.externo).length, 1, "o bloqueio de migração continua");
});

test("horário padrão: rejeita dia faltando, semana toda de folga, almoço fora do expediente", async () => {
  bancoFalso();
  await assert.rejects(() => agenda.salvarPadrao(UUIDS.bruno, SEMANA().slice(0, 6)), /7 dias/);
  await assert.rejects(() => agenda.salvarPadrao(UUIDS.bruno, SEMANA().map((d) => ({ dow: d.dow, trabalha: false }))), /pelo menos um dia/);
  await assert.rejects(() => agenda.salvarPadrao(UUIDS.bruno, SEMANA({ 2: { almocoInicio: "19:00", almocoFim: "20:00" } })), /almoço/);
  await assert.rejects(() => agenda.salvarPadrao(UUIDS.bruno, SEMANA({ 3: { fim: "08:00" } })), /expediente/);
});

test("lerPadrao: sem padrão salvo, vem preenchido com a última semana publicada", async () => {
  const dias = [];
  for (let i = 1; i <= 7; i++) {
    const dia = A.daquiA(-i);
    const dow = diaDaSemana(dia);
    dias.push({ profissional_id: UUIDS.bruno, dia, inicio: "10:00", fim: "19:00", almoco_inicio: "13:00", almoco_fim: "14:00", confirmada_em: dow === 0 ? null : "2026-01-01T00:00:00Z" });
  }
  bancoFalso({ agendaDia: dias });
  const p = await agenda.lerPadrao(UUIDS.bruno);
  assert.equal(p.origem, "ultima");
  assert.deepEqual(p.dias.map((d) => d.dow), [1, 2, 3, 4, 5, 6, 0]);
  assert.equal(p.dias[0].inicio, "10:00");
  assert.equal(p.dias[0].almocoInicio, "13:00");
  assert.equal(p.dias[6].trabalha, false, "domingo estava de folga");
});

test("lerPadrao: sem padrão e sem agenda publicada, sugere 09:00–18:00 de segunda a sábado", async () => {
  bancoFalso();
  const p = await agenda.lerPadrao(UUIDS.bruno);
  assert.equal(p.origem, "nenhum");
  assert.equal(p.dias.filter((d) => d.trabalha).length, 6);
});

test("Sempre aberta: abre hoje até +29 nos dias de trabalho, com o almoço do padrão", async () => {
  const b = bancoFalso({ modo: "sempre" });
  await agenda.salvarPadrao(UUIDS.bruno, SEMANA());
  const r = await agenda.abrirAgenda(UUIDS.bruno);
  assert.equal(r.semPadrao, false);
  const dias = b.agendaDia.map((l) => l.dia).sort();
  assert.ok(dias[0] >= A.hoje() && dias[dias.length - 1] <= A.daquiA(29));
  assert.ok(b.agendaDia.every((l) => diaDaSemana(l.dia) !== 0), "domingo é folga");
  assert.ok(b.agendaDia.every((l) => l.confirmada_em && l.almoco_inicio === "12:00" && l.almoco_fim === "13:00"));
  let esperado = 0;
  for (let i = 0; i < 30; i++) if (diaDaSemana(A.daquiA(i)) !== 0) esperado++;
  assert.equal(r.abertos, esperado);
});

test("Sempre aberta: nunca sobrescreve folga nem ajuste manual, e repetir não duplica", async () => {
  const folga = A.daquiA(2);
  const ajuste = A.daquiA(3);
  const b = bancoFalso({
    modo: "sempre",
    agendaDia: [
      { profissional_id: UUIDS.bruno, dia: folga, inicio: "09:00", fim: "18:00", almoco_inicio: null, almoco_fim: null, confirmada_em: null },
      { profissional_id: UUIDS.bruno, dia: ajuste, inicio: "13:00", fim: "17:00", almoco_inicio: null, almoco_fim: null, confirmada_em: "2026-01-01T00:00:00Z" },
    ],
  });
  await agenda.salvarPadrao(UUIDS.bruno, SEMANA({ 0: { trabalha: true }, 1: { trabalha: true } }));
  await agenda.abrirAgenda(UUIDS.bruno);
  const antes = b.agendaDia.length;
  assert.equal(b.agendaDia.find((l) => l.dia === folga).confirmada_em, null, "folga continua folga");
  assert.equal(b.agendaDia.find((l) => l.dia === ajuste).inicio, "13:00", "ajuste manual fica");
  const r2 = await agenda.abrirAgenda(UUIDS.bruno);
  assert.equal(r2.abertos, 0);
  assert.equal(b.agendaDia.length, antes);
});

test("Sempre aberta: barbeiro sem horário padrão não abre sozinho", async () => {
  const b = bancoFalso({ modo: "sempre" });
  const r = await agenda.abrirAgendaDaBarbearia(UUIDS.barbearia);
  assert.equal(r.abertos, 0);
  assert.deepEqual(r.semPadrao, ["Bruno", "Rafael"]);
  assert.equal(b.agendaDia.length, 0);
});

test("agendador diário: só renova barbearias em 'sempre'", async () => {
  let b = bancoFalso({ modo: "semana" });
  await agenda.salvarPadrao(UUIDS.bruno, SEMANA());
  assert.equal((await agenda.abrirAgendasDeTodas()).barbearias, 0);
  assert.equal(b.agendaDia.length, 0);
  b = bancoFalso({ modo: "sempre" });
  await agenda.salvarPadrao(UUIDS.bruno, SEMANA());
  const r = await agenda.abrirAgendasDeTodas();
  assert.equal(r.barbearias, 1);
  assert.ok(r.abertos > 20);
  assert.ok(b.agendaDia.length > 20);
});

test("o cron diário abre as agendas antes do aviso do clube", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "api", "config.js"), "utf8");
  assert.match(src, /if \(chamadaDoAgendador\(req\)\) await abrirAgendasDeTodas\(\)/);
  assert.match(src, /avisoDiarioDoClube\(req, res\)/);
});

test("dono escolhe 'Sempre aberta': grava o modo e já abre os dias", async () => {
  const b = bancoFalso({ modo: "semana" });
  await agenda.salvarPadrao(UUIDS.bruno, SEMANA());
  const r = await A.chamar(eu, { metodo: "POST", corpo: { acao: "config-barbearia", agendaPublicacao: "sempre" }, token: "token-dono" });
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.modo, "sempre");
  assert.ok(r.body.abertos > 20);
  assert.deepEqual(r.body.semPadrao, ["Rafael"], "quem falta aparece para o dono");
  assert.equal(b.modo, "sempre");
});

test("dono escolhe 'Por semana' ou 'Por dia': só grava, não abre nada; valor inválido é recusado", async () => {
  const b = bancoFalso({ modo: "sempre" });
  await agenda.salvarPadrao(UUIDS.bruno, SEMANA());
  const r = await A.chamar(eu, { metodo: "POST", corpo: { acao: "config-barbearia", agendaPublicacao: "dia" }, token: "token-dono" });
  assert.equal(r.statusCode, 200);
  assert.equal(b.modo, "dia");
  assert.equal(b.agendaDia.length, 0);
  const ruim = await A.chamar(eu, { metodo: "POST", corpo: { acao: "config-barbearia", agendaPublicacao: "sempre-sempre" }, token: "token-dono" });
  assert.equal(ruim.statusCode, 400);
  assert.equal(b.modo, "dia");
});

test("barbeiro não muda o modo da barbearia", async () => {
  const b = bancoFalso();
  const r = await A.chamar(eu, { metodo: "POST", corpo: { acao: "config-barbearia", agendaPublicacao: "sempre" }, token: "token-bruno" });
  assert.equal(r.statusCode, 403);
  assert.equal(b.barbeariaPatch.length, 0);
});

test("barbeiro salva o próprio padrão; em 'sempre' os dias abrem na hora, nos outros modos não", async () => {
  let b = bancoFalso({ modo: "sempre" });
  let r = await A.chamar(eu, { metodo: "POST", corpo: { acao: "padrao-salvar", dias: SEMANA() }, token: "token-bruno" });
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.origem, "padrao");
  assert.ok(r.body.abertos > 20);
  assert.ok(b.agendaDia.every((l) => l.profissional_id === UUIDS.bruno));
  b = bancoFalso({ modo: "semana" });
  r = await A.chamar(eu, { metodo: "POST", corpo: { acao: "padrao-salvar", dias: SEMANA() }, token: "token-bruno" });
  assert.equal(r.body.abertos, 0);
  assert.equal(b.agendaDia.length, 0);
  assert.equal(b.disp.length, 6);
});

test("dono salva e lê o padrão de qualquer barbeiro da equipe; de outra barbearia não", async () => {
  const b = bancoFalso({ modo: "semana" });
  let r = await A.chamar(equipe, { metodo: "POST", corpo: { acao: "padrao-salvar", profissionalId: UUIDS.rafael, dias: SEMANA() }, token: "token-dono" });
  assert.equal(r.statusCode, 200);
  assert.ok(b.disp.every((d) => d.profissional_id === UUIDS.rafael));
  r = await A.chamar(equipe, { query: { padrao: "1", profissionalId: UUIDS.rafael }, token: "token-dono" });
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.origem, "padrao");
  r = await A.chamar(equipe, { metodo: "POST", corpo: { acao: "padrao-salvar", profissionalId: UUIDS.rafael, dias: SEMANA() }, token: "token-bruno" });
  assert.equal(r.statusCode, 403);
});

test("almoço do padrão não trava horário errado quando o dono muda o almoço do dia", async () => {
  const { dadosDoDia } = require("../lib/disponibilidade");
  const dia = A.daquiA(1);
  const dow = diaDaSemana(dia);
  const linha = (extra) => ({ inicio: "09:00", fim: "18:00", almoco_inicio: null, almoco_fim: null, confirmada_em: "2026-01-01T00:00:00Z", ...extra });
  const rotas = (agendaLinha) => [
    { padrao: /\/rest\/v1\/agenda_dia/, resposta: { corpo: [agendaLinha] } },
    { padrao: /\/rest\/v1\/bloqueios/, resposta: { corpo: [{ tipo: "recorrente", inicio: "12:00:00", fim: "13:00:00" }, { tipo: "pontual", inicio: "16:00:00", fim: "17:00:00" }] } },
    { padrao: /\/rest\/v1\/pedidos/, resposta: { corpo: [] } },
  ];
  assert.ok(dow >= 0);
  A.instalarFetch(rotas(linha({ almoco_inicio: "14:00:00", almoco_fim: "15:00:00" })));
  let d = await dadosDoDia(UUIDS.bruno, dia);
  assert.deepEqual(d.bloqueios.map((x) => x.inicio), ["16:00:00", "14:00:00"], "o padrão das 12h sai; o almoço do dia e o bloqueio pontual ficam");
  A.instalarFetch(rotas(linha()));
  d = await dadosDoDia(UUIDS.bruno, dia);
  assert.deepEqual(d.bloqueios.map((x) => x.inicio), ["12:00:00", "16:00:00"], "dia sem almoço próprio mantém o padrão");
});

// ---------- fase 42: o horário vale para sempre, o mês, a semana ou só um dia ----------
const { hojeBr, somaDias } = require("../lib/horarios");
const segundaDe = (iso) => somaDias(iso, -((diaDaSemana(iso) + 6) % 7));
const linhaDia = (extra = {}) => ({ profissional_id: UUIDS.bruno, inicio: "09:00:00", fim: "18:00:00", almoco_inicio: "12:00:00", almoco_fim: "13:00:00", confirmada_em: "2026-01-01T00:00:00Z", origem: "semana", ...extra });

test("a migração da fase 42 só acrescenta: origem do dia e agenda_sempre do barbeiro", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase", "fase42-horario-validade.sql"), "utf8");
  assert.match(sql, /alter table agenda_dia add column if not exists origem text/);
  assert.match(sql, /origem in \('sempre','mes','semana','dia'\)/);
  assert.match(sql, /alter table profissionais add column if not exists agenda_sempre boolean not null default false/);
  assert.match(sql, /agenda_publicacao = 'sempre'/);
  assert.doesNotMatch(sql, /drop (table|column)/i);
});

test("escopo 'A semana': grava segunda a domingo com origem 'semana', sem os dias que já passaram", async () => {
  const b = bancoFalso();
  const hoje = hojeBr();
  const seg = segundaDe(somaDias(hoje, 14));
  const r = await agenda.aplicarHorario(UUIDS.bruno, { escopo: "semana", de: somaDias(seg, 3), dias: SEMANA() });
  assert.equal(r.de, seg, "qualquer dia da semana serve: ela começa na segunda");
  assert.equal(r.ate, somaDias(seg, 6));
  assert.equal(r.abertos, 6);
  assert.equal(r.folgas, 1);
  assert.equal(b.agendaDia.length, 6, "domingo sem linha: já é fora do site");
  assert.ok(b.agendaDia.every((l) => l.origem === "semana" && l.confirmada_em && l.almoco_inicio === "12:00"));
  assert.equal(b.sempre.length, 0, "semana é temporária: não liga o 'sempre'");
  assert.equal(b.disp.length, 0, "e não mexe no horário padrão");
});

test("escopo 'A semana' na semana atual deixa de fora o que já passou", async () => {
  const hoje = hojeBr();
  const seg = segundaDe(hoje);
  const b = bancoFalso();
  const r = await agenda.aplicarHorario(UUIDS.bruno, { escopo: "semana", de: hoje, dias: SEMANA({ 0: { trabalha: true } }) });
  assert.equal(r.de, hoje);
  assert.ok(r.de >= seg);
  assert.ok(b.agendaDia.every((l) => l.dia >= hoje));
  assert.equal(r.abertos, b.agendaDia.length);
});

test("escopo 'O mês todo': de hoje (ou do dia 1) até o último dia, com origem 'mes'; só até 2 meses à frente", async () => {
  const b = bancoFalso();
  const hoje = hojeBr();
  const mes = hoje.slice(0, 7);
  const r = await agenda.aplicarHorario(UUIDS.bruno, { escopo: "mes", de: mes + "-01", dias: SEMANA() });
  assert.equal(r.de, hoje);
  assert.ok(r.ate.startsWith(mes) && !somaDias(r.ate, 1).startsWith(mes), "termina no último dia do mês");
  const esperados = [];
  for (let d = r.de; d <= r.ate; d = somaDias(d, 1)) if (diaDaSemana(d) !== 0) esperados.push(d);
  assert.deepEqual(b.agendaDia.map((l) => l.dia).sort(), esperados);
  assert.ok(b.agendaDia.every((l) => l.origem === "mes"));
  const [y, m] = mes.split("-").map(Number);
  const em = (n) => { const t = y * 12 + m - 1 + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}-01`; };
  await agenda.aplicarHorario(UUIDS.bruno, { escopo: "mes", de: em(2), dias: SEMANA(), simular: true });
  await assert.rejects(agenda.aplicarHorario(UUIDS.bruno, { escopo: "mes", de: em(3), dias: SEMANA() }), /mês atual ou um dos 2 seguintes/);
  await assert.rejects(agenda.aplicarHorario(UUIDS.bruno, { escopo: "mes", de: em(-1), dias: SEMANA() }), /mês atual ou um dos 2 seguintes/);
});

test("escopo 'Sempre': salva o horário padrão, liga o agenda_sempre e publica hoje até hoje+29", async () => {
  const b = bancoFalso();
  const hoje = hojeBr();
  const r = await agenda.aplicarHorario(UUIDS.bruno, { escopo: "sempre", dias: SEMANA() });
  assert.equal(r.de, hoje);
  assert.equal(r.ate, somaDias(hoje, 29));
  assert.equal(b.disp.length, 6, "o horário padrão foi salvo");
  assert.deepEqual(b.sempre, [UUIDS.bruno]);
  assert.ok(b.agendaDia.length > 20 && b.agendaDia.every((l) => l.origem === "sempre"));
});

test("Sempre reescreve os dias já abertos com o horário novo, menos os mudados um a um (a não ser que peça)", async () => {
  const hoje = hojeBr();
  const amanha = somaDias(hoje, 1);
  const depois = somaDias(hoje, 2);
  const b = bancoFalso({ agendaDia: [linhaDia({ dia: amanha, origem: "sempre" }), linhaDia({ dia: depois, origem: "dia", inicio: "10:00:00", fim: "14:00:00", almoco_inicio: null, almoco_fim: null })] });
  const novo = SEMANA({ 1: { fim: "20:00" }, 2: { fim: "20:00" }, 3: { fim: "20:00" }, 4: { fim: "20:00" }, 5: { fim: "20:00" }, 6: { fim: "20:00" }, 0: { trabalha: true, fim: "20:00" } });
  const r = await agenda.aplicarHorario(UUIDS.bruno, { escopo: "sempre", dias: novo });
  const linha = (d) => b.agendaDia.find((l) => l.dia === d);
  assert.equal(linha(amanha).fim, "20:00", "o dia que já estava aberto passa a valer o horário novo");
  assert.ok(r.mudam.some((x) => x.dia === amanha && /18:00/.test(x.antes) && /20:00/.test(x.depois)));
  assert.equal(linha(depois).fim, "14:00:00", "o dia mudado um a um fica como está");
  assert.equal(linha(depois).origem, "dia");
  assert.deepEqual(r.mantidos, [{ dia: depois, resumo: "10:00–14:00" }]);
  await agenda.aplicarHorario(UUIDS.bruno, { escopo: "sempre", dias: novo, trocarAjustes: true });
  assert.equal(linha(depois).fim, "20:00", "com 'Trocar também esses dias', ele muda");
  assert.equal(linha(depois).origem, "sempre");
});

test("simular só calcula: nada é gravado e o aviso diz o que mudaria", async () => {
  const hoje = hojeBr();
  const dia = somaDias(hoje, 1);
  const b = bancoFalso({ agendaDia: [linhaDia({ dia, confirmada_em: null })] });
  const r = await agenda.aplicarHorario(UUIDS.bruno, { escopo: "sempre", dias: SEMANA({ 0: { trabalha: true }, 1: { trabalha: true }, 2: { trabalha: true }, 3: { trabalha: true }, 4: { trabalha: true }, 5: { trabalha: true } }), simular: true });
  assert.equal(r.simulado, true);
  assert.ok(r.abertos > 25);
  assert.ok(r.mudam.some((x) => x.dia === dia && x.antes === "folga"));
  assert.equal(b.agendaDia.length, 1);
  assert.equal(b.agendaDia[0].confirmada_em, null);
  assert.equal(b.disp.length, 0);
  assert.equal(b.sempre.length, 0);
});

test("escopo 'Só um dia': folga ou horário só daquele dia, com origem 'dia'; passado e além de hoje+90 são recusados", async () => {
  const b = bancoFalso();
  const hoje = hojeBr();
  const dia = somaDias(hoje, 3);
  let r = await agenda.aplicarHorario(UUIDS.bruno, { escopo: "dia", dia: { dia, folga: true } });
  assert.equal(r.folgas, 1);
  assert.equal(r.abertos, 0);
  assert.equal(b.agendaDia.length, 1, "a folga vira linha (se não, a renovação do 'sempre' abriria o dia de novo)");
  assert.equal(b.agendaDia[0].confirmada_em, null);
  assert.equal(b.agendaDia[0].origem, "dia");
  r = await agenda.aplicarHorario(UUIDS.bruno, { escopo: "dia", dia: { dia, inicio: "10:00", fim: "15:00", almocoInicio: "", almocoFim: "" } });
  assert.equal(r.abertos, 1);
  assert.ok(r.mudam.some((x) => x.antes === "folga" && x.depois === "10:00–15:00"));
  assert.equal(b.agendaDia[0].almoco_inicio, null, "sem almoço naquele dia");
  assert.ok(b.agendaDia[0].confirmada_em);
  await assert.rejects(agenda.aplicarHorario(UUIDS.bruno, { escopo: "dia", dia: { dia: somaDias(hoje, -1), folga: true } }), /hoje ou um dia futuro/);
  await assert.rejects(agenda.aplicarHorario(UUIDS.bruno, { escopo: "dia", dia: { dia: somaDias(hoje, 91), folga: true } }), /90 dias/);
  await assert.rejects(agenda.aplicarHorario(UUIDS.bruno, { escopo: "ano", dias: SEMANA() }), /até quando/);
  const longe = await agenda.aplicarHorario(UUIDS.bruno, { escopo: "semana", de: somaDias(hoje, 85), dias: SEMANA(), simular: true });
  assert.ok(longe.ate <= somaDias(hoje, 90), "a semana é cortada em hoje+90");
  await assert.rejects(agenda.aplicarHorario(UUIDS.bruno, { escopo: "semana", de: somaDias(hoje, 120), dias: SEMANA() }), /longe demais/);
});

test("foraDoHorario: pega folga, fora do expediente e almoço novo, só nos dias que mudam", async () => {
  const hoje = hojeBr();
  const dia = somaDias(hoje, 2);
  const outro = somaDias(hoje, 3);
  const pedido = (id, d, horario, status = "confirmado") => ({ id, profissional_id: UUIDS.bruno, dia: d, horario, duracao_min: 30, cliente: "Cliente " + id, servico: "Corte", status });
  const montar = () => bancoFalso({
    agendaDia: [linhaDia({ dia }), linhaDia({ dia: outro })],
    pedidos: [pedido("a", dia, "10:00"), pedido("b", dia, "13:30"), pedido("c", dia, "17:30"), pedido("d", dia, "14:30"), pedido("e", outro, "15:00")],
  });
  montar();
  let r = await agenda.aplicarHorario(UUIDS.bruno, { escopo: "dia", dia: { dia, folga: true }, simular: true });
  assert.deepEqual(r.foraDoHorario.map((p) => p.id).sort(), ["a", "b", "c", "d"], "folga: todos do dia, e só dele (o 'e' é de outro dia)");
  montar();
  r = await agenda.aplicarHorario(UUIDS.bruno, { escopo: "dia", dia: { dia, inicio: "09:00", fim: "17:00", almocoInicio: "14:00", almocoFim: "15:00" }, simular: true });
  assert.deepEqual(r.foraDoHorario.map((p) => p.id).sort(), ["c", "d"], "17:30 passa do fim e 14:30 cai no almoço novo; 10:00 e 13:30 cabem");
  assert.equal(r.foraDoHorario[0].cliente.startsWith("Cliente"), true);
  montar();
  r = await agenda.aplicarHorario(UUIDS.bruno, { escopo: "dia", dia: { dia, inicio: "09:00", fim: "18:00", almocoInicio: "12:00", almocoFim: "13:00" }, simular: true });
  assert.deepEqual(r.foraDoHorario, [], "o mesmo horário não muda nada");
  assert.deepEqual(r.mudam, []);
});

test("o agendador renova só quem tem agenda_sempre, só dias sem linha, com origem 'sempre'", async () => {
  const hoje = hojeBr();
  const amanha = somaDias(hoje, 1);
  const b = bancoFalso({
    sempre: [UUIDS.bruno],
    agendaDia: [linhaDia({ dia: amanha, origem: "dia", inicio: "11:00:00", fim: "12:00:00", almoco_inicio: null, almoco_fim: null })],
    disp: [1, 2, 3, 4, 5, 6, 0].flatMap((dow) => [UUIDS.bruno, UUIDS.rafael].map((id) => ({ profissional_id: id, dia_semana: dow, inicio: "09:00:00", fim: "18:00:00" }))),
  });
  const r = await agenda.abrirAgendasDeTodas();
  assert.equal(r.profissionais, 1);
  assert.ok(b.agendaDia.every((l) => l.profissional_id === UUIDS.bruno), "Rafael não renova");
  assert.equal(b.agendaDia.filter((l) => l.dia === amanha).length, 1);
  assert.equal(b.agendaDia.find((l) => l.dia === amanha).origem, "dia", "não sobrescreve o dia mudado");
  assert.equal(b.agendaDia.find((l) => l.dia === amanha).inicio, "11:00:00");
  assert.ok(b.agendaDia.filter((l) => l.origem === "sempre").length > 25);
  const antes = b.agendaDia.length;
  await agenda.abrirAgendasDeTodas();
  assert.equal(b.agendaDia.length, antes, "repetir não duplica");
});

test("dia mudado 'sem almoço' não fica travado pelo almoço do horário padrão; os de migração continuam", async () => {
  const { dadosDoDia } = require("../lib/disponibilidade");
  const dia = A.daquiA(1);
  const linha = (extra) => ({ inicio: "09:00", fim: "14:00", almoco_inicio: null, almoco_fim: null, confirmada_em: "2026-01-01T00:00:00Z", ...extra });
  const bloqueios = [{ tipo: "recorrente", inicio: "12:00:00", fim: "13:00:00", externo: null }, { tipo: "recorrente", inicio: "15:00:00", fim: "16:00:00", externo: "booksy:1" }, { tipo: "pontual", inicio: "10:00:00", fim: "10:30:00", externo: null }];
  const rotas = (l) => [
    { padrao: /\/rest\/v1\/agenda_dia/, resposta: { corpo: [l] } },
    { padrao: /\/rest\/v1\/bloqueios/, resposta: { corpo: bloqueios } },
    { padrao: /\/rest\/v1\/pedidos/, resposta: { corpo: [] } },
  ];
  A.instalarFetch(rotas(linha({ origem: "dia" })));
  let d = await dadosDoDia(UUIDS.bruno, dia);
  assert.deepEqual(d.bloqueios.map((x) => x.inicio), ["15:00:00", "10:00:00"], "o almoço do padrão sai; migração e bloqueio pontual ficam");
  A.instalarFetch(rotas(linha()));
  d = await dadosDoDia(UUIDS.bruno, dia);
  assert.deepEqual(d.bloqueios.map((x) => x.inicio), ["12:00:00", "15:00:00", "10:00:00"], "linha antiga (sem origem) segue a regra de antes");
});

test("Voltar ao horário de sempre regrava o dia pelo padrão (origem 'sempre'); sem padrão salvo, recusa", async () => {
  // Um dia de trabalho (seg a sáb): "daqui a 2 dias" cai num domingo quando o teste roda na sexta (falhava toda sexta-feira)
  let dia = somaDias(hojeBr(), 2);
  if (new Date(dia + "T12:00:00Z").getUTCDay() === 0) dia = somaDias(dia, 1);
  const b = bancoFalso({ agendaDia: [linhaDia({ dia, origem: "dia", inicio: "10:00:00", fim: "11:00:00", almoco_inicio: null, almoco_fim: null })] });
  await assert.rejects(agenda.voltarAoPadrao(UUIDS.bruno, dia), /horário de sempre/);
  await agenda.salvarPadrao(UUIDS.bruno, SEMANA({ 1: { fim: "19:00" }, 2: { fim: "19:00" }, 3: { fim: "19:00" }, 4: { fim: "19:00" }, 5: { fim: "19:00" }, 6: { fim: "19:00" } }));
  const r = await agenda.voltarAoPadrao(UUIDS.bruno, dia);
  const l = b.agendaDia.find((x) => x.dia === dia);
  assert.equal(l.origem, "sempre");
  assert.equal(l.fim, "19:00");
  assert.equal(l.almoco_inicio, "12:00");
  assert.equal(r.ok, true);
});

test("Parar de abrir sozinho desliga o agenda_sempre e mantém os dias já abertos", async () => {
  const b = bancoFalso({ sempre: [UUIDS.bruno], agendaDia: [linhaDia({ dia: somaDias(hojeBr(), 1) })] });
  const r = await A.chamar(eu, { metodo: "POST", corpo: { acao: "horario-parar" }, token: "token-bruno" });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(b.sempre, []);
  assert.equal(b.agendaDia.length, 1);
});

test("rotas: o barbeiro só mexe na agenda dele; o dono, em qualquer barbeiro da barbearia dele", async () => {
  const dia = somaDias(hojeBr(), 3);
  const b = bancoFalso();
  // barbeiro: o profissionalId do corpo é ignorado, vale a conta dele
  let r = await A.chamar(eu, { metodo: "POST", corpo: { acao: "horario-aplicar", profissionalId: UUIDS.rafael, escopo: "dia", dia: { dia, folga: true } }, token: "token-bruno" });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(b.agendaDia.map((l) => l.profissional_id), [UUIDS.bruno]);
  // dono: escolhe o barbeiro
  r = await A.chamar(equipe, { metodo: "POST", corpo: { acao: "horario-aplicar", profissionalId: UUIDS.rafael, escopo: "sempre", dias: SEMANA() }, token: "token-dono" });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(b.sempre, [UUIDS.rafael]);
  assert.ok(b.disp.every((d) => d.profissional_id === UUIDS.rafael));
  // barbeiro não usa a rota do dono
  r = await A.chamar(equipe, { metodo: "POST", corpo: { acao: "horario-aplicar", profissionalId: UUIDS.rafael, escopo: "sempre", dias: SEMANA() }, token: "token-bruno" });
  assert.equal(r.statusCode, 403);
  // pedido sem profissional que seja da barbearia
  r = await A.chamar(equipe, { metodo: "POST", corpo: { acao: "horario-aplicar", profissionalId: "nao-e-uuid", escopo: "dia", dia: { dia, folga: true } }, token: "token-dono" });
  assert.equal(r.statusCode, 404);
});

test("cobertura da agenda: o último dia publicado de hoje em diante e quem abre sozinho", async () => {
  const hoje = hojeBr();
  bancoFalso({ sempre: [UUIDS.rafael], agendaDia: [linhaDia({ dia: somaDias(hoje, 1) }), linhaDia({ dia: somaDias(hoje, 4) }), linhaDia({ dia: somaDias(hoje, 9), confirmada_em: null })] });
  const c = await agenda.coberturaDe([UUIDS.bruno, UUIDS.rafael], hoje);
  assert.equal(c[UUIDS.bruno].publicadoAte, somaDias(hoje, 4), "folga (sem confirmação) não conta");
  assert.equal(c[UUIDS.bruno].agendaSempre, false);
  assert.equal(c[UUIDS.rafael].agendaSempre, true);
  assert.equal(c[UUIDS.rafael].publicadoAte, null);
});

test("telas: janela 'Horário de ...' com 4 escolhas, confirmação, aviso aos clientes, cartões e avisos de cobertura", () => {
  const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const ag = ler("painel-agenda.js");
  for (const t of ["Vale para", "O mês todo", "A semana", "Só um dia", "A partir de hoje, sem data para acabar", "Parar de abrir sozinho", "Folga neste dia", "Bloquear só um intervalo (ex.: médico das 14h às 16h)", "Voltar ao horário de sempre", "Trocar também esses dias", "Estes dias foram ajustados um a um e não mudam", "Ficam fora do novo horário", "Avise estes clientes", "Abrir mais dias", "não tem nenhum dia aberto no site", "no site vai só até"]) assert.ok(ag.includes(t), t);
  assert.match(ag, /P\.janelaHorario = janelaHorario/);
  assert.match(ag, /simular: simular/);
  assert.match(ag, /P\.mensagem\("imprevisto"/);
  assert.match(ag, /P\.segundaDaProxima\(\) \|\| segundaDe\(hoje\)/);
  assert.match(ler("painel-comum.js"), /Tivemos um imprevisto e não vamos conseguir te atender/);
  const dono = ler("painel-dono.html");
  for (const t of ["Mudar um dia", "Horário do dia", "Sempre aberta", "No site até", "Fora do site", "P.avisosDeCobertura", "ctx.horarioDoDia", "horario-aplicar"]) assert.ok(dono.includes(t), t);
  for (const t of ["Agenda no site", "Por semana", "Agenda da semana", "Horário padrão", "agendaPublicacao", "avisoProximaSemana"]) assert.ok(!dono.includes(t), "saiu: " + t);
  assert.match(ler("painel-quadro.js"), /ctx\.horarioDoDia\(c, dia\)/);
  const barbeiro = ler("painel-barbeiro.html");
  for (const t of ["Meu horário", "Horário do dia", "P.avisosDeCobertura", "horario-aplicar", "horario-parar"]) assert.ok(barbeiro.includes(t), t);
  for (const t of ["Confirmar agenda do dia", "A próxima semana ainda não está no site", "Meu horário padrão", "padrao-salvar"]) assert.ok(!barbeiro.includes(t), "saiu: " + t);
});
