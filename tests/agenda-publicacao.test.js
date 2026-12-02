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
function bancoFalso({ modo = "semana", disp = [], agendaDia = [], bloqueios = [] } = {}) {
  const banco = { modo, disp: [...disp], agendaDia: [...agendaDia], bloqueios: [...bloqueios], barbeariaPatch: [] };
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
    { padrao: /\/rest\/v1\/profissionais\?id=eq\./, resposta: (u) => ({ corpo: [{ id: u.includes(UUIDS.rafael) ? UUIDS.rafael : UUIDS.bruno, nome: "Fulano", perfil_user_id: null }] }) },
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
          for (const n of corpo) if (!banco.agendaDia.some((l) => l.profissional_id === n.profissional_id && l.dia === n.dia)) banco.agendaDia.push(n);
          return { status: 201 };
        }
        const de = (u.match(/dia=gte\.([\d-]+)/) || [])[1];
        const ate = (u.match(/dia=lte\.([\d-]+)/) || [])[1];
        let l = banco.agendaDia.filter((x) => x.profissional_id === id && (!de || x.dia >= de) && (!ate || x.dia <= ate));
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

test("telas: o dono tem as 3 opções, o barbeiro edita o padrão e as faixas mudam conforme o modo", () => {
  const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const dono = ler("painel-dono.html");
  for (const t of ["Sempre aberta", "Por semana", "Por dia", "Agenda no site", "Horário padrão", "Sem horário padrão"]) assert.ok(dono.includes(t), t);
  assert.match(dono, /agendaPublicacao: modo/);
  assert.match(dono, /P\.segundaDaProxima\(\)/);
  const barbeiro = ler("painel-barbeiro.html");
  assert.match(barbeiro, /Confirmar agenda do dia/);
  assert.match(barbeiro, /A próxima semana ainda não está no site/);
  assert.match(barbeiro, /padrao-salvar/);
  const ag = ler("painel-agenda.js");
  assert.match(ag, /P\.editorPadrao = editorPadrao/);
  assert.match(ag, /dow === 0 \? 1 : 8 - dow/);
});
