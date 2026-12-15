// Atendimento marcado conta como Realizado (pedido do Tiago, 15/12, para a Dom Manolo): a equipe só marca a exceção.
// O marcado que já aconteceu vira Realizado ao fechar o caixa, no botão da aba Caixa e, de manhã, nos dias que passaram sem
// caixa; a exceção (Realizado -> Não realizado) tira o que o Realizado tinha gravado e só vale com o caixa do dia aberto.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const pedido = require("../api/pedido");
const config = require("../api/config");
const { realizarMarcados, realizarDeTodas, realizarLinhas, parteDoRealizado, jaAconteceu } = require("../lib/realizado-padrao");

const { UUIDS } = A;
const B = UUIDS.barbearia;
const CAIXA = "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0";
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const AGENDADOR = { "user-agent": "vercel-cron/1.0" };

const SERVICOS = [
  { nome: "Corte", preco: "40.00", comissao_pct: null, combo: null, comissao_base: null },
  { nome: "Botox", preco: "60.00", comissao_pct: "20.00", combo: null, comissao_base: null },
  { nome: "Botox + corte", preco: "95.00", comissao_pct: null, combo: ["Botox", "Corte"], comissao_base: null },
  { nome: "Luzes", preco: "95.00", comissao_pct: "20.00", combo: null, comissao_base: null },
  { nome: "Infantil com certificado", preco: "40.00", comissao_pct: null, combo: null, comissao_base: "35.00" },
  { nome: "Manutenção de Prótese Capilar", preco: "130.00", comissao_pct: "20.00", combo: null, comissao_base: null },
];
const BARBEIROS = [{ id: UUIDS.bruno, comissao_pct: "40.00" }, { id: UUIDS.rafael, comissao_pct: "50.00" }];

let contador = 0;
const idDe = () => "aaaaaaaa-0000-4000-8000-" + String(++contador).padStart(12, "0");
function marcado(extra) {
  return { id: idDe(), barbearia_id: B, dia: A.daquiA(-1), horario: "10:00:00", status: "confirmado", servico: "Corte", valor: "40.00", profissional_id: UUIDS.bruno, clube_assinante_id: null, cliente_id: null, simulado: false, ...extra };
}

// Filtros do endereço, o bastante para o banco falso devolver só o que o servidor pediu
function filtrar(pedidos, url) {
  const q = new URL(url).searchParams;
  return pedidos.filter((p) => {
    for (const f of q.getAll("dia")) {
      const i = f.indexOf(".");
      const op = f.slice(0, i), v = f.slice(i + 1);
      if (op === "eq" && p.dia !== v) return false;
      if (op === "gte" && p.dia < v) return false;
      if (op === "lt" && !(p.dia < v)) return false;
      if (op === "lte" && !(p.dia <= v)) return false;
    }
    const st = q.get("status");
    const em = st && /^in\.\((.*)\)$/.exec(st);
    if (em && !em[1].split(",").includes(p.status)) return false;
    const igual = st && /^eq\.(.*)$/.exec(st);
    if (igual && p.status !== igual[1]) return false;
    if (q.get("simulado") === "eq.false" && p.simulado) return false;
    const b = q.get("barbearia_id");
    if (b && b !== "eq." + p.barbearia_id) return false;
    return true;
  });
}

// Banco falso com a lista de preços, os barbeiros e os atendimentos (o PATCH muda os atendimentos de verdade)
function banco(pedidos, { caixas = [], lojas = [{ id: B }], servicos = SERVICOS, extras = [] } = {}) {
  return A.instalarFetch([
    ...A.rotasDeConta(),
    ...extras,
    { metodo: "GET", padrao: /rest[/]v1[/]barbearias[?]demonstracao=is[.]null/, resposta: () => ({ corpo: lojas }) },
    { metodo: "GET", padrao: /rest[/]v1[/]servicos_precos[?]/, resposta: (url) => ({ corpo: servicos.filter((s) => s.nome === decodeURIComponent(/nome=eq[.]([^&]*)/.exec(url)[1])) }) },
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]id=in[.]/, resposta: (url) => ({ corpo: BARBEIROS.filter((p) => url.includes(p.id)) }) },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]barbearia_id=eq[.][^&]+&dia=gte/, resposta: () => ({ corpo: caixas }) },
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]/, resposta: (url) => ({ corpo: filtrar(pedidos, url) }) },
    {
      metodo: "PATCH",
      padrao: /rest[/]v1[/]pedidos[?]id=in[.]/,
      resposta: (url, o, corpo) => {
        const ids = /id=in[.][(]([^)]*)[)]/.exec(url)[1].split(",");
        const guarda = /status=in[.][(]([^)]*)[)]/.exec(url);
        const feitos = [];
        for (const p of pedidos) {
          if (ids.includes(p.id) && (!guarda || guarda[1].split(",").includes(p.status))) { Object.assign(p, corpo); feitos.push({ ...p }); }
        }
        return { corpo: feitos };
      },
    },
  ]);
}
const patchesDePedidos = (chamadas) => chamadas.filter((c) => c.metodo === "PATCH" && /rest[/]v1[/]pedidos[?]/.test(c.url));
const idsDoPatch = (c) => /id=in[.][(]([^)]*)[)]/.exec(c.url)[1].split(",");
const patchDe = (chamadas, id) => patchesDePedidos(chamadas).find((c) => idsDoPatch(c).includes(id));

test("Realizado por padrão: o marcado de um dia que passou vira Realizado com o valor e a comissão de sempre, sem forma de pagamento", async () => {
  const p1 = marcado({ valor: "40.00" });
  const p2 = marcado({ horario: "11:00:00", valor: "40.00" });
  const p3 = marcado({ profissional_id: UUIDS.rafael, valor: null });
  const p4 = marcado({ servico: "Luzes", valor: "95.00" });
  const p5 = marcado({ servico: "Botox + corte", profissional_id: UUIDS.rafael, valor: "95.00" });
  const p6 = marcado({ servico: "Infantil com certificado", valor: "40.00" });
  const p7 = marcado({ servico: "Infantil com certificado", valor: "0.00", clube_assinante_id: "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1" });
  const cancelado = marcado({ status: "cancelado" });
  const hoje = marcado({ dia: A.hoje() });
  const demo = marcado({ simulado: true });
  const lista = [p1, p2, p3, p4, p5, p6, p7, cancelado, hoje, demo];
  const chamadas = banco(lista);

  const r = await realizarMarcados(B, A.daquiA(-1));
  assert.deepEqual(r, { realizados: 7, semPreco: 0, falharam: 0, restantes: 0 });
  const busca = chamadas.find((c) => c.metodo === "GET" && c.url.includes("/pedidos?") && c.url.includes("status=in.(confirmado,avulso)"));
  assert.ok(busca.url.includes("dia=eq." + A.daquiA(-1)) && busca.url.includes("simulado=eq.false") && busca.url.includes("barbearia_id=eq." + B), busca.url);

  // Mesmo serviço, barbeiro e situação do valor: uma chamada só (6 grupos para 7 atendimentos)
  assert.equal(patchesDePedidos(chamadas).length, 6);
  const grupo = patchDe(chamadas, p1.id);
  assert.deepEqual(idsDoPatch(grupo).sort(), [p1.id, p2.id].sort());
  assert.ok(grupo.url.includes("barbearia_id=eq." + B) && grupo.url.includes("status=in.(confirmado,avulso)"), "só muda o que ainda está marcado");
  assert.match(grupo.headers.Prefer, /return=representation/);
  assert.deepEqual(grupo.corpo, { status: "realizado", motivo: null, comissao_pct: 40 }, "o valor que já estava gravado não muda e a forma de pagamento fica em branco");
  // Valor que faltava: o preço da lista; a % do barbeiro
  assert.deepEqual(patchDe(chamadas, p3.id).corpo, { status: "realizado", motivo: null, valor: 40, comissao_pct: 50 });
  // A % própria do serviço vale no lugar da do barbeiro
  assert.equal(patchDe(chamadas, p4.id).corpo.comissao_pct, 20);
  // Combo: média ponderada das partes (Botox 60 a 20% e Corte 40 a 50% do barbeiro = 32%)
  assert.equal(patchDe(chamadas, p5.id).corpo.comissao_pct, 32);
  // Comissão sobre valor fixo (R$ 35 a 40% = R$ 14); a do clube já vem gravada e não entra
  assert.deepEqual(patchDe(chamadas, p6.id).corpo, { status: "realizado", motivo: null, comissao_pct: 40, comissao_valor: 14 });
  assert.equal("comissao_valor" in patchDe(chamadas, p7.id).corpo, false);
  for (const c of patchesDePedidos(chamadas)) assert.ok(!("forma_pagamento" in c.corpo) && !("gorjeta" in c.corpo), "ninguém disse como o cliente pagou");

  assert.deepEqual(lista.map((p) => p.status), ["realizado", "realizado", "realizado", "realizado", "realizado", "realizado", "realizado", "cancelado", "confirmado", "confirmado"], "cancelado, hoje e demonstração ficam como estavam");
});

test("Realizado por padrão: a conta do valor e da comissão é uma só, a mesma de marcar Realizado um por um", () => {
  const servico = { nome: "Luzes", preco: "95.00", comissao_pct: "20.00" };
  assert.deepEqual(parteDoRealizado({ valor: null, clube_assinante_id: null }, servico, { comissao_pct: "40.00" }), { valor: 95, comissao_pct: 20 });
  assert.deepEqual(parteDoRealizado({ valor: "80.00", clube_assinante_id: null }, servico, { comissao_pct: "40.00" }), { comissao_pct: 20 }, "o valor gravado não muda");
  assert.deepEqual(parteDoRealizado({ valor: "80.00", clube_assinante_id: null }, servico, { comissao_pct: "40.00" }, 120), { valor: 120, comissao_pct: 20 }, "o valor que quem atende informou vale");
  assert.deepEqual(parteDoRealizado({ valor: null, clube_assinante_id: null }, null, null), { valor: null, comissao_pct: null }, "serviço fora da lista e sem barbeiro");
  const painel = ler("lib/pedidos-painel.js");
  assert.ok(painel.includes("Object.assign(corpo, parteDoRealizado(atual[0], servico, prof, corpo.valor))"), "marcar um por um usa a mesma conta");
});

test("Realizado por padrão: hoje só entra o que já chegou na hora marcada; dia que vem não entra", async () => {
  const hoje = "2026-12-15";
  const cedo = marcado({ dia: hoje, horario: "09:00:00" });
  const agora = marcado({ dia: hoje, horario: "12:00:00" });
  const depois = marcado({ dia: hoje, horario: "12:01:00" });
  const noite = marcado({ dia: hoje, horario: "18:00:00", status: "avulso" });
  const chamadas = banco([cedo, agora, depois, noite]);
  const r = await realizarMarcados(B, hoje, { hoje, agoraMin: 12 * 60 });
  assert.equal(r.realizados, 2);
  assert.deepEqual([cedo.status, agora.status, depois.status, noite.status], ["realizado", "realizado", "confirmado", "avulso"]);
  assert.equal(jaAconteceu({ dia: hoje, horario: "12:00:00" }, hoje, 12 * 60), true);
  assert.equal(jaAconteceu({ dia: hoje, horario: "12:01:00" }, hoje, 12 * 60), false);
  assert.equal(jaAconteceu({ dia: "2026-12-14", horario: "23:59:00" }, hoje, 0), true, "dia que passou: inteiro");
  assert.equal(jaAconteceu({ dia: "2026-12-16", horario: "00:00:00" }, hoje, 23 * 60), false);

  const antes = chamadas.length;
  assert.deepEqual(await realizarMarcados(B, "2026-12-16", { hoje, agoraMin: 12 * 60 }), { realizados: 0, semPreco: 0, falharam: 0, restantes: 0 });
  assert.equal(chamadas.length, antes, "dia que vem: nem consulta o banco");
});

test("Realizado por padrão: o que o Realizado grava sem preço aparece na conta (semPreco) e quem marcou no meio tempo não é trocado", async () => {
  const semPreco = marcado({ servico: "Serviço fora da lista", valor: null });
  const jaFeito = marcado({ status: "realizado", valor: "55.00" });
  banco([semPreco, jaFeito]);
  const r = await realizarMarcados(B, A.daquiA(-1));
  assert.equal(r.realizados, 1);
  assert.equal(r.semPreco, 1, "serviço que não está na lista fica sem preço: a tela avisa para ajustar");
  assert.equal(semPreco.valor, null);
  assert.equal(jaFeito.valor, "55.00");
  // Dois toques ao mesmo tempo: o segundo não acha mais nada marcado
  assert.equal((await realizarMarcados(B, A.daquiA(-1))).realizados, 0);
});

test("Realizado por padrão: sem hora para acabar (limiteMs) o que sobra fica para o dia seguinte", async () => {
  const lista = [marcado(), marcado({ servico: "Luzes", valor: "95.00" })];
  const chamadas = banco(lista);
  const r = await realizarLinhas(B, lista, { limiteMs: -1 });
  assert.deepEqual(r, { realizados: 0, semPreco: 0, falharam: 0, restantes: 2 });
  assert.equal(patchesDePedidos(chamadas).length, 0);
  assert.deepEqual(lista.map((p) => p.status), ["confirmado", "confirmado"]);
});

test("Agendador: só os dias que passaram sem caixa (nem aberto nem fechado), até 60 dias atrás, das barbearias de verdade", async () => {
  const semCaixa = marcado({ dia: A.daquiA(-1) });
  const caixaAberto = marcado({ dia: A.daquiA(-2) });
  const caixaFechado = marcado({ dia: A.daquiA(-3) });
  const antigo = marcado({ dia: A.daquiA(-61) });
  const limite = marcado({ dia: A.daquiA(-60) });
  const deHoje = marcado({ dia: A.hoje() });
  const lista = [semCaixa, caixaAberto, caixaFechado, antigo, limite, deHoje];
  const chamadas = banco(lista, { caixas: [{ dia: A.daquiA(-2) }, { dia: A.daquiA(-3) }] });

  const r = await realizarDeTodas();
  assert.equal(r.barbearias, 1);
  assert.equal(r.realizados, 2);
  assert.deepEqual(lista.map((p) => p.status), ["realizado", "confirmado", "confirmado", "confirmado", "realizado", "confirmado"], "dia com caixa (aberto ou fechado), mais de 60 dias e hoje ficam com a equipe");
  const lojas = chamadas.find((c) => c.url.includes("/barbearias?"));
  assert.ok(lojas.url.includes("demonstracao=is.null"), "barbearia de demonstração nunca entra");
  const busca = chamadas.find((c) => c.metodo === "GET" && c.url.includes("/pedidos?"));
  assert.ok(busca.url.includes("simulado=eq.false") && busca.url.includes("dia=gte." + A.daquiA(-60)) && busca.url.includes("dia=lt." + A.hoje()), busca.url);

  // O agendador da Vercel roda isso junto com o aviso diário; quem não é o agendador não dispara nada
  const fonte = ler("api/config.js");
  assert.ok(/if \(chamadaDoAgendador\(req\)\) await realizarDeTodas\(\)/.test(fonte), "só o agendador chama");
  const outra = lista.map((p) => ({ ...p, status: "confirmado" }));
  const c2 = banco(outra);
  const navegador = await A.chamar(config, { query: { lembretes: "clube" } });
  assert.equal(navegador.statusCode, 401);
  assert.equal(c2.filter((c) => c.url.includes("demonstracao=is.null")).length, 0, "sem o agendador, nada é marcado");
  const agendador = await A.chamar(config, { query: { lembretes: "clube" }, headers: AGENDADOR });
  assert.equal(agendador.statusCode, 200, JSON.stringify(agendador.body));
  assert.ok(c2.some((c) => c.url.includes("demonstracao=is.null")), "o agendador marca");
  assert.equal(outra[0].status, "realizado");
});

test("Agendador: uma barbearia com problema não impede as outras", async () => {
  const outraLoja = "99999999-aaaa-4aaa-8aaa-999999999999";
  const dela = marcado({ barbearia_id: outraLoja });
  const minha = marcado();
  banco([dela, minha], { lojas: [{ id: outraLoja }, { id: B }], extras: [{ metodo: "GET", padrao: new RegExp("rest[/]v1[/]caixas[?]barbearia_id=eq[.]" + outraLoja), resposta: { status: 500, corpo: { message: "falhou" } } }] });
  const real = console.error;
  console.error = () => {};
  try {
    const r = await realizarDeTodas();
    assert.equal(r.falharam, 1);
    assert.equal(r.realizados, 1, "a outra barbearia foi em frente");
  } finally {
    console.error = real;
  }
  assert.deepEqual([dela.status, minha.status], ["confirmado", "realizado"]);
});

// ---------- fechar o caixa ----------
function bancoDoCaixa(pedidos, { caixa = { id: CAIXA, dia: A.hoje(), troco: "50.00", aberto_em: new Date().toISOString(), fechado_em: null }, patchDePedidos } = {}) {
  const extras = [
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]barbearia_id=eq[.][^&]+&dia=eq[.]/, resposta: () => ({ corpo: caixa ? [caixa] : [] }) },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]produto_movimentos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixa_movimentos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]barbearia_id/, resposta: { corpo: [] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]caixas[?]id=eq[.]/, resposta: (u, o, corpo) => ({ corpo: [{ id: CAIXA, ...corpo }] }) },
  ];
  if (patchDePedidos) extras.unshift({ metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]id=in[.]/, resposta: patchDePedidos });
  return banco(pedidos, { extras });
}
const doDia = (extra) => marcado({ dia: A.hoje(), horario: "00:00:00", ...extra });

test("fechar o caixa: o marcado que já aconteceu vira Realizado antes da conta; a gaveta esperada não muda", async () => {
  const feito = doDia({ status: "realizado", horario: "08:00:00", valor: "30.00", forma_pagamento: "dinheiro" });
  const m1 = doDia({ valor: "40.00" });
  const m2 = doDia({ status: "avulso", servico: "Luzes", valor: "55.00", profissional_id: UUIDS.rafael });
  const chamadas = bancoDoCaixa([feito, m1, m2]);

  const r = await A.chamar(equipe, { metodo: "POST", query: { area: "caixa" }, corpo: { acao: "fechar", contado: "80,00" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(r.body.realizados, 2, "a tela diz quantos foram contados");
  assert.equal(r.body.esperado, 80, "50 de troco + 30 em dinheiro: o que ficou sem forma não é dinheiro da gaveta");
  assert.equal(r.body.diferenca, 0);
  assert.deepEqual([m1.status, m2.status], ["realizado", "realizado"]);

  const ordem = chamadas.filter((c) => c.metodo === "PATCH").map((c) => (c.url.includes("/pedidos?") ? "pedidos" : c.url.includes("/caixas?") ? "caixa" : "outro"));
  assert.deepEqual(ordem, ["pedidos", "pedidos", "caixa"], "primeiro conta os atendimentos, depois fecha o caixa");
  const fecha = chamadas.find((c) => c.metodo === "PATCH" && c.url.includes("/caixas?"));
  assert.equal(fecha.corpo.resumo.entradas.sem, 95, "a foto do dia guarda o que entrou sem forma informada");
  assert.equal(fecha.corpo.resumo.entradas.dinheiro, 30);
  assert.equal(fecha.corpo.resumo.total, 125);
});

test("fechar o caixa: se algum não deu para contar, não fecha sem avisar", async () => {
  const m1 = doDia({ valor: "40.00" });
  const chamadas = bancoDoCaixa([m1], { patchDePedidos: () => ({ status: 500, corpo: { message: "banco fora do ar" } }) });
  const real = console.error;
  console.error = () => {};
  try {
    const r = await A.chamar(equipe, { metodo: "POST", query: { area: "caixa" }, corpo: { acao: "fechar", contado: "50,00" }, token: "token-dono" });
    assert.equal(r.statusCode, 503);
    assert.match(r.body.message, /Nada foi fechado/);
  } finally {
    console.error = real;
  }
  assert.equal(chamadas.filter((c) => c.metodo === "PATCH" && c.url.includes("/caixas?")).length, 0, "o caixa continua aberto");
  assert.equal(m1.status, "confirmado");
});

test("fechar o caixa: caixa que não existe ou já fechado não conta nada", async () => {
  const m1 = doDia();
  const sem = bancoDoCaixa([m1], { caixa: null });
  let r = await A.chamar(equipe, { metodo: "POST", query: { area: "caixa" }, corpo: { acao: "fechar", contado: "50,00" }, token: "token-dono" });
  assert.equal(r.statusCode, 409);
  const fechado = bancoDoCaixa([m1], { caixa: { id: CAIXA, dia: A.hoje(), troco: "0", fechado_em: new Date().toISOString() } });
  r = await A.chamar(equipe, { metodo: "POST", query: { area: "caixa" }, corpo: { acao: "fechar", contado: "50,00" }, token: "token-dono" });
  assert.equal(r.statusCode, 409);
  assert.equal(m1.status, "confirmado", "nada mudou");
  assert.equal(sem.filter((c) => c.metodo === "PATCH").length + fechado.filter((c) => c.metodo === "PATCH").length, 0);
});

test("botão Contar todos como Realizado: só dono, só com o caixa do dia aberto; o resto fica como estava", async () => {
  const m1 = doDia({ valor: "40.00" });
  const m2 = doDia({ servico: "Serviço fora da lista", valor: null });
  const adiante = marcado({ dia: A.daquiA(1) });
  bancoDoCaixa([m1, m2, adiante], { caixa: null });
  const chama = (token, corpo) => A.chamar(equipe, { metodo: "POST", query: { area: "caixa" }, corpo: { acao: "realizar-marcados", ...corpo }, token });
  let r = await chama("token-dono", {});
  assert.equal(r.statusCode, 409, "sem caixa aberto não conta");
  assert.match(r.body.message, /Abra o caixa antes/);

  const aberto = { id: CAIXA, dia: A.hoje(), troco: "0", fechado_em: null };
  const comCaixa = bancoDoCaixa([m1, m2, adiante], { caixa: aberto });
  r = await chama("token-bruno", {});
  assert.equal(r.statusCode, 403, "o caixa é só do dono");
  assert.equal(m1.status, "confirmado");
  r = await chama("token-dono", {});
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.realizados, r.body.semPreco], [2, 1], "dois contados; um deles ficou sem preço, a tela avisa");
  assert.deepEqual([m1.status, m2.status, adiante.status], ["realizado", "realizado", "confirmado"]);
  assert.equal(patchesDePedidos(comCaixa).length, 2);

  const fechado = bancoDoCaixa([marcado({ dia: A.hoje(), horario: "00:00:00" })], { caixa: { ...aberto, fechado_em: new Date().toISOString() } });
  r = await chama("token-dono", {});
  assert.equal(r.statusCode, 409, "caixa fechado guarda a foto do dia");
  assert.equal(patchesDePedidos(fechado).length, 0);
});

test("caixa: cada atendimento marcado diz se já conta como Realizado (já aconteceu) e quantos entram ao fechar", async () => {
  const passado = [marcado({ dia: A.daquiA(-1), horario: "09:00:00" }), marcado({ dia: A.daquiA(-1), horario: "23:00:00", status: "avulso" }), marcado({ dia: A.daquiA(-1), status: "realizado", forma_pagamento: "pix" })];
  bancoDoCaixa(passado, { caixa: { id: CAIXA, dia: A.daquiA(-1), troco: "0", fechado_em: null } });
  let r = await A.chamar(equipe, { query: { area: "caixa", dia: A.daquiA(-1) }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.pendentes, r.body.aContar], [2, 2], "dia que passou: tudo o que está marcado entra");
  assert.deepEqual(r.body.semRealizado.map((p) => p.conta), [true, true]);

  const adiante = [marcado({ dia: A.daquiA(1), horario: "09:00:00" })];
  bancoDoCaixa(adiante, { caixa: { id: CAIXA, dia: A.daquiA(1), troco: "0", fechado_em: null } });
  r = await A.chamar(equipe, { query: { area: "caixa", dia: A.daquiA(1) }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.pendentes, r.body.aContar, r.body.semRealizado[0].conta], [1, 0, false], "dia que vem: ainda não aconteceu, fica de fora");
});

// ---------- a exceção: Realizado -> Não realizado ----------
const NOVO = "bbbbbbbb-0000-4000-8000-000000000001";
function bancoDaExcecao({ atual, fechado = false, patch, extras = [] }) {
  return A.instalarFetch([
    ...A.rotasDeConta(),
    ...extras,
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: () => ({ corpo: fechado ? [{ id: CAIXA }] : [] }) },
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: { corpo: [atual] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: patch || ((u, o, corpo) => ({ corpo: [{ id: NOVO, barbearia_id: B, dia: atual.dia, servico: atual.servico, ...corpo }] })) },
  ]);
}
const atualRealizado = (extra) => ({ id: NOVO, status: "realizado", profissional_id: UUIDS.bruno, dia: A.daquiA(-1), servico: "Corte", valor: "40.00", forma_pagamento: "pix", gorjeta: "5.00", clube_assinante_id: null, ...extra });
const excecao = (token, corpo) => A.chamar(pedido, { metodo: "PATCH", corpo: { id: NOVO, status: "nao_realizado", motivo: "cliente_nao_apareceu", ...corpo }, token });

test("exceção: o dono marca como Não realizado um atendimento que já está Realizado e o que o Realizado gravou sai", async () => {
  const chamadas = bancoDaExcecao({ atual: atualRealizado() });
  const r = await excecao("token-dono");
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(r.body.pedido.status, "nao_realizado");
  const patch = chamadas.find((c) => c.metodo === "PATCH");
  assert.ok(patch.url.includes("status=eq.realizado") && patch.url.includes("barbearia_id=eq." + B), "só muda o que ainda está Realizado, desta barbearia");
  assert.deepEqual(patch.corpo, { status: "nao_realizado", motivo: "cliente_nao_apareceu", comissao_pct: null, forma_pagamento: null, gorjeta: null, comissao_valor: null }, "sem comissão, forma de pagamento nem gorjeta");
  assert.ok(!("valor" in patch.corpo), "o valor do atendimento continua gravado");
  const confere = chamadas.find((c) => c.url.includes("/caixas?"));
  assert.ok(confere.url.includes("dia=eq." + A.daquiA(-1)) && confere.url.includes("fechado_em=not.is.null"), "olha se o caixa DAQUELE dia foi fechado");
});

test("exceção: caixa do dia fechado pede para reabrir; barbeiro não faz; do clube a comissão fica", async () => {
  let chamadas = bancoDaExcecao({ atual: atualRealizado(), fechado: true });
  let r = await excecao("token-dono");
  assert.equal(r.statusCode, 409);
  assert.match(r.body.message, /caixa de \d\d\/\d\d já foi fechado.*Reabra o caixa/);
  assert.equal(chamadas.filter((c) => c.metodo === "PATCH").length, 0, "nada foi gravado");

  chamadas = bancoDaExcecao({ atual: atualRealizado() });
  r = await excecao("token-bruno");
  assert.equal(r.statusCode, 403, "a exceção do Realizado é do dono (o caixa é do dono)");
  assert.equal(chamadas.filter((c) => c.metodo === "PATCH").length, 0);

  chamadas = bancoDaExcecao({ atual: atualRealizado({ clube_assinante_id: "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1" }) });
  r = await excecao("token-dono", { motivo: "reagendado" });
  assert.equal(r.statusCode, 200);
  const corpo = chamadas.find((c) => c.metodo === "PATCH").corpo;
  assert.equal(corpo.motivo, "reagendado");
  assert.ok(!("comissao_valor" in corpo), "a comissão do clube veio do agendamento e fica");

  r = await excecao("token-dono", { motivo: "outro" });
  assert.equal(r.statusCode, 400, "o motivo continua obrigatório");
});

test("exceção: dois toques ao mesmo tempo não repetem; atendimento marcado que ainda não foi encerrado segue como antes", async () => {
  bancoDaExcecao({ atual: atualRealizado(), patch: { corpo: [] } });
  let r = await excecao("token-dono");
  assert.equal(r.statusCode, 409);
  assert.match(r.body.message, /já foi alterado/);

  // Confirmado -> Não realizado é o caminho de sempre (não olha o caixa nem exige o dono)
  const chamadas = bancoDaExcecao({ atual: atualRealizado({ status: "confirmado", forma_pagamento: null, gorjeta: null }), patch: (u, o, corpo) => ({ corpo: [{ id: NOVO, ...corpo }] }) });
  r = await excecao("token-bruno");
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const patch = chamadas.find((c) => c.metodo === "PATCH");
  assert.ok(patch.url.includes("status=in.(confirmado,avulso)"));
  assert.deepEqual(patch.corpo, { status: "nao_realizado", motivo: "cliente_nao_apareceu" });
  assert.equal(chamadas.filter((c) => c.url.includes("/caixas?")).length, 0);
});

// ---------- prótese capilar ----------
const FICHA = "f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1";
const CLIENTE = "c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2";

test("prótese: o Realizado por padrão vira manutenção na ficha do cliente, como marcar Realizado na agenda", async () => {
  const p = marcado({ servico: "Manutenção de Prótese Capilar", valor: null, cliente_id: CLIENTE, dia: A.daquiA(-2) });
  const outro = marcado({ servico: "Corte", cliente_id: CLIENTE });
  const chamadas = banco([p, outro], {
    extras: [
      { metodo: "GET", padrao: /rest[/]v1[/]clientes[?]id=eq[.]/, resposta: { corpo: [{ telefone: "11999990000" }] } },
      { metodo: "GET", padrao: /rest[/]v1[/]protese_clientes[?]/, resposta: { corpo: [{ id: FICHA, profissional_id: UUIDS.bruno, ultima_manutencao: A.daquiA(-30), aplicada_em: A.daquiA(-90) }] } },
      { metodo: "POST", padrao: /rest[/]v1[/]protese_manutencoes/, resposta: { status: 201 } },
      { metodo: "PATCH", padrao: /rest[/]v1[/]protese_clientes[?]id=eq[.]/, resposta: { status: 204 } },
    ],
  });
  const r = await realizarMarcados(B, A.daquiA(-2));
  assert.equal(r.realizados, 1);
  assert.equal(patchDe(chamadas, p.id).corpo.valor, 130, "o preço da lista, como no Realizado de sempre");
  const nova = chamadas.find((c) => c.metodo === "POST" && c.url.includes("protese_manutencoes"));
  assert.equal(nova.corpo.pedido_id, p.id);
  assert.equal(nova.corpo.protese_cliente_id, FICHA);
  assert.equal(nova.corpo.dia, A.daquiA(-2));
  assert.equal(nova.corpo.tipo, "manutencao");
  const ficha = chamadas.find((c) => c.metodo === "PATCH" && c.url.includes("protese_clientes"));
  assert.equal(ficha.corpo.ultima_manutencao, A.daquiA(-2), "a próxima manutenção conta daqui");
  assert.equal(chamadas.filter((c) => c.metodo === "POST" && c.url.includes("protese_manutencoes")).length, 1, "só o de prótese lança manutenção");
});

test("prótese: a exceção tira a manutenção da ficha e volta a última manutenção para a anterior", async () => {
  const dia = A.daquiA(-2);
  const anterior = A.daquiA(-40);
  const rotas = (ultima) => [
    { metodo: "DELETE", padrao: /rest[/]v1[/]protese_manutencoes[?]pedido_id=eq[.]/, resposta: { corpo: [{ protese_cliente_id: FICHA, dia }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]protese_clientes[?]id=eq[.]/, resposta: { corpo: [{ id: FICHA, ultima_manutencao: ultima }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]protese_manutencoes[?]protese_cliente_id=eq[.]/, resposta: { corpo: [{ dia: anterior }] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]protese_clientes[?]id=eq[.]/, resposta: { status: 204 } },
  ];
  let chamadas = bancoDaExcecao({ atual: atualRealizado({ servico: "Manutenção de Prótese Capilar", dia }), extras: rotas(dia) });
  let r = await excecao("token-dono");
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const apagou = chamadas.find((c) => c.metodo === "DELETE");
  assert.ok(apagou.url.includes("pedido_id=eq." + NOVO) && apagou.url.includes("barbearia_id=eq." + B));
  assert.deepEqual(chamadas.find((c) => c.metodo === "PATCH" && c.url.includes("protese_clientes")).corpo, { ultima_manutencao: anterior });

  // A ficha já tinha uma manutenção mais nova (feita depois): a data dela não muda
  chamadas = bancoDaExcecao({ atual: atualRealizado({ servico: "Manutenção de Prótese Capilar", dia }), extras: rotas(A.daquiA(-1)) });
  r = await excecao("token-dono");
  assert.equal(r.statusCode, 200);
  assert.equal(chamadas.filter((c) => c.metodo === "PATCH" && c.url.includes("protese_clientes")).length, 0);

  // Atendimento que não é de prótese não mexe na ficha
  chamadas = bancoDaExcecao({ atual: atualRealizado(), extras: rotas(dia) });
  r = await excecao("token-dono");
  assert.equal(r.statusCode, 200);
  assert.equal(chamadas.filter((c) => c.metodo === "DELETE").length, 0);

  // Se a ficha falhar, a mudança do atendimento vale mesmo assim
  const real = console.error;
  console.error = () => {};
  try {
    chamadas = bancoDaExcecao({ atual: atualRealizado({ servico: "Manutenção de Prótese Capilar", dia }), extras: [{ metodo: "DELETE", padrao: /protese_manutencoes/, resposta: { status: 500, corpo: { message: "falhou" } } }] });
    r = await excecao("token-dono");
    assert.equal(r.statusCode, 200, "o atendimento ficou como Não realizado");
  } finally {
    console.error = real;
  }
});

// ---------- telas ----------
test("telas: o caixa lista os marcados com Não realizado em cada um, um botão para contar todos, e o Realizado ganha a exceção", () => {
  const aba = ler("painel-caixa.js");
  assert.ok(aba.includes('acao: "realizar-marcados"') && aba.includes("Contar todos como Realizado") && aba.includes("function contarMarcados"), "botão que conta já o marcado como Realizado");
  assert.ok(aba.includes("Atendimento marcado conta como Realizado: ao fechar o caixa"), "o aviso diz a regra");
  assert.ok(aba.includes("p.conta === false") && aba.includes("ainda não aconteceu"), "o que ainda não chegou na hora é avisado");
  const entradas = aba.slice(aba.indexOf("function desenharEntradas"), aba.indexOf("function registrarAtendimento"));
  assert.ok(entradas.includes("P.naoRealizado(p, contextoDaAgenda())") && entradas.includes('"Não realizado"'), "cada atendimento já contado tem o botão da exceção");
  assert.ok(entradas.includes("Todo atendimento marcado conta como Realizado") && entradas.includes("Sem forma quer dizer"), "a lista explica a regra e o Sem forma");
  assert.ok(aba.includes(" como Realizado ao fechar. Algum não aconteceu?") && aba.includes("dados.aContar"), "a janela de fechar avisa quantos entram sozinhos");
  assert.ok(aba.includes("foram contados") && aba.includes("x.realizados"), "depois de fechar, diz quantos foram contados");
  assert.ok(aba.includes("j.aContar") && aba.includes("ainda não chegaram na hora"), "o resultado do dia explica o que ainda não entrou");
  const agenda = ler("painel-agenda.js");
  assert.ok(agenda.includes("Este atendimento estava contado como Realizado. Ao registrar, ele sai da conta do caixa e do Financeiro."), "a janela da exceção diz o que muda");
  assert.ok(agenda.includes('var quem = [P.hm(p.horario), p.cliente, p.servico]'), "e qual atendimento é");
  assert.ok(ler("painel-dono.html").includes("Atendimento marcado conta como Realizado") && ler("painel-barbeiro.html").includes("Atendimento marcado conta como Realizado"), "os dois painéis explicam a regra no Para encerrar");
  assert.ok(ler("painel.css").includes(".cx-mov.cx-com-nao") && ler("painel.css").includes(".cx-mov-acoes"), "o botão da exceção tem estilo, junto com o Ajustar na segunda linha");
  assert.ok(entradas.includes('h("div", { class: "cx-mov-acoes" }, [nao, mudar])'), "as duas ações do ajuste do caixa ficam juntas embaixo de cada atendimento");
});

// ---------- desfazer a exceção: Não realizado -> Realizado (pedido do Tiago, 15/12: marcou o atendimento errado) ----------
const atualNao = (extra) => ({ id: NOVO, status: "nao_realizado", profissional_id: UUIDS.bruno, dia: A.daquiA(-1), servico: "Corte", valor: "40.00", forma_pagamento: null, gorjeta: null, clube_assinante_id: null, ...extra });
// A lista de preços e o barbeiro: o Realizado de sempre precisa deles para a comissão
const contasDoRealizado = [
  { metodo: "GET", padrao: /rest[/]v1[/]servicos_precos[?]/, resposta: (url) => ({ corpo: SERVICOS.filter((s) => s.nome === decodeURIComponent(/nome=eq[.]([^&]*)/.exec(url)[1])) }) },
  { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]id=eq[.]/, resposta: (url) => ({ corpo: BARBEIROS.filter((p) => url.includes(p.id)) }) },
];
const desfazer = (token, corpo) => A.chamar(pedido, { metodo: "PATCH", corpo: { id: NOVO, status: "realizado", ...corpo }, token });
const patchUnico = (chamadas) => chamadas.find((c) => c.metodo === "PATCH" && /rest[/]v1[/]pedidos[?]/.test(c.url));
const semPatch = (chamadas) => chamadas.filter((c) => c.metodo === "PATCH").length === 0;

test("desfazer: o dono volta um Não realizado para Realizado, com o valor gravado e a comissão de sempre, sem forma de pagamento", async () => {
  const chamadas = bancoDaExcecao({ atual: atualNao(), extras: contasDoRealizado });
  const r = await desfazer("token-dono");
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(r.body.pedido.status, "realizado");
  const patch = patchUnico(chamadas);
  assert.ok(patch.url.includes("status=eq.nao_realizado") && patch.url.includes("barbearia_id=eq." + B), "só muda o que ainda está Não realizado, desta barbearia");
  assert.deepEqual(patch.corpo, { status: "realizado", motivo: null, comissao_pct: 40 }, "o motivo sai, o valor gravado fica e a forma de pagamento volta em branco");
  const confere = chamadas.find((c) => c.url.includes("/caixas?"));
  assert.ok(confere.url.includes("dia=eq." + A.daquiA(-1)) && confere.url.includes("fechado_em=not.is.null"), "olha se o caixa DAQUELE dia foi fechado");
});

test("desfazer: sem valor gravado vale o preço da lista; o Desfazer logo depois de marcar devolve a forma e a gorjeta que tinha", async () => {
  let chamadas = bancoDaExcecao({ atual: atualNao({ valor: null }), extras: contasDoRealizado });
  let r = await desfazer("token-dono");
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(patchUnico(chamadas).corpo, { status: "realizado", motivo: null, valor: 40, comissao_pct: 40 });

  chamadas = bancoDaExcecao({ atual: atualNao(), extras: contasDoRealizado });
  r = await desfazer("token-dono", { forma_pagamento: "pix", gorjeta: 5 });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(patchUnico(chamadas).corpo, { status: "realizado", motivo: null, comissao_pct: 40, forma_pagamento: "pix", gorjeta: 5 });

  r = await desfazer("token-dono", { forma_pagamento: "cheque" });
  assert.equal(r.statusCode, 400, "forma de pagamento que não existe continua recusada");
});

test("desfazer: caixa do dia fechado pede para reabrir; dia que vem e dois toques ao mesmo tempo não gravam", async () => {
  let chamadas = bancoDaExcecao({ atual: atualNao(), fechado: true, extras: contasDoRealizado });
  let r = await desfazer("token-dono");
  assert.equal(r.statusCode, 409);
  assert.match(r.body.message, /caixa de \d\d\/\d\d já foi fechado.*Reabra o caixa/);
  assert.ok(semPatch(chamadas), "nada foi gravado");

  chamadas = bancoDaExcecao({ atual: atualNao({ dia: A.daquiA(1) }), extras: contasDoRealizado });
  r = await desfazer("token-dono");
  assert.equal(r.statusCode, 409);
  assert.match(r.body.message, /ainda não aconteceu/);
  assert.ok(semPatch(chamadas));

  bancoDaExcecao({ atual: atualNao(), patch: { corpo: [] }, extras: contasDoRealizado });
  r = await desfazer("token-dono");
  assert.equal(r.statusCode, 409);
  assert.match(r.body.message, /já foi alterado/);
});

test("desfazer: o barbeiro faz nos atendimentos dele; no de outro barbeiro, não", async () => {
  let chamadas = bancoDaExcecao({ atual: atualNao(), extras: contasDoRealizado });
  let r = await desfazer("token-bruno");
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(chamadas.filter((c) => c.metodo === "PATCH").length, 1);

  chamadas = bancoDaExcecao({ atual: atualNao({ profissional_id: UUIDS.rafael }), extras: contasDoRealizado });
  r = await desfazer("token-bruno");
  assert.equal(r.statusCode, 403);
  assert.ok(semPatch(chamadas));
});

test("desfazer: a comissão do clube fica; o que não está Não realizado segue as regras de sempre", async () => {
  let chamadas = bancoDaExcecao({ atual: atualNao({ clube_assinante_id: "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1", valor: "0.00" }), extras: contasDoRealizado });
  let r = await desfazer("token-dono");
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.ok(!("comissao_valor" in patchUnico(chamadas).corpo), "a comissão do clube veio do agendamento e fica");

  // Cancelado e já Realizado não voltam por aqui: só dá para encerrar o confirmado ou avulso
  for (const status of ["cancelado", "realizado"]) {
    chamadas = bancoDaExcecao({ atual: atualNao({ status }), extras: contasDoRealizado });
    r = await desfazer("token-dono");
    assert.equal(r.statusCode, 409, status);
    assert.match(r.body.message, /Só dá para encerrar/);
    assert.ok(semPatch(chamadas), status);
  }

  // Confirmado -> Realizado segue o caminho de sempre: não olha o caixa
  chamadas = bancoDaExcecao({ atual: atualNao({ status: "confirmado" }), extras: contasDoRealizado, patch: (u, o, corpo) => ({ corpo: [{ id: NOVO, servico: "Corte", dia: A.daquiA(-1), ...corpo }] }) });
  r = await desfazer("token-dono");
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.ok(patchUnico(chamadas).url.includes("status=in.(confirmado,avulso)"));
  assert.equal(chamadas.filter((c) => c.url.includes("/caixas?")).length, 0);
});

test("desfazer: a prótese volta a ser manutenção na ficha do cliente", async () => {
  const dia = A.daquiA(-2);
  const rotas = [
    ...contasDoRealizado,
    { metodo: "GET", padrao: /rest[/]v1[/]clientes[?]id=eq[.]/, resposta: { corpo: [{ telefone: "11999990000" }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]protese_clientes[?]/, resposta: { corpo: [{ id: FICHA, profissional_id: UUIDS.bruno, ultima_manutencao: A.daquiA(-40), aplicada_em: A.daquiA(-90) }] } },
    { metodo: "POST", padrao: /rest[/]v1[/]protese_manutencoes/, resposta: { status: 201 } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]protese_clientes[?]id=eq[.]/, resposta: { status: 204 } },
  ];
  const chamadas = bancoDaExcecao({
    atual: atualNao({ servico: "Manutenção de Prótese Capilar", valor: "130.00", dia }),
    extras: rotas,
    patch: (u, o, corpo) => ({ corpo: [{ id: NOVO, barbearia_id: B, dia, servico: "Manutenção de Prótese Capilar", cliente_id: CLIENTE, profissional_id: UUIDS.bruno, ...corpo }] }),
  });
  const r = await desfazer("token-dono");
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const nova = chamadas.find((c) => c.metodo === "POST" && c.url.includes("protese_manutencoes"));
  assert.equal(nova.corpo.pedido_id, NOVO);
  assert.equal(nova.corpo.protese_cliente_id, FICHA);
  assert.equal(nova.corpo.dia, dia);
  assert.equal(chamadas.find((c) => c.metodo === "PATCH" && c.url.includes("protese_clientes")).corpo.ultima_manutencao, dia, "a próxima manutenção conta daqui de novo");
});

test("caixa: os marcados como Não realizado do dia vêm numa lista, com o motivo, para desfazer; a conta e a lista dos marcados não mudam", async () => {
  const feito = doDia({ status: "realizado", horario: "08:00:00", valor: "30.00", forma_pagamento: "dinheiro" });
  const nao1 = doDia({ status: "nao_realizado", horario: "09:30:00", motivo: "cliente_nao_apareceu", cliente: "João", valor: "40.00" });
  const nao2 = doDia({ status: "nao_realizado", horario: "08:30:00", motivo: "reagendado", cliente: "Maria", servico: "Luzes", valor: null });
  const outroDia = doDia({ status: "nao_realizado", dia: A.daquiA(-1), cliente: "Outro dia" });
  bancoDoCaixa([feito, nao1, nao2, outroDia]);
  const r = await A.chamar(equipe, { query: { area: "caixa" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.naoRealizados.map((p) => [p.horario, p.cliente, p.motivo]), [["08:30", "Maria", "reagendado"], ["09:30", "João", "cliente_nao_apareceu"]], "só os do dia, por horário, com o motivo");
  assert.equal(r.body.naoRealizados[0].valor, null);
  assert.deepEqual([r.body.total, r.body.pendentes, r.body.realizados.length], [30, 0, 1], "não entram na conta nem na lista dos marcados");
});

test("telas: Voltar para Realizado no cartão do atendimento e na lista de Não realizados do caixa, e Desfazer logo depois de marcar", () => {
  const agenda = ler("painel-agenda.js");
  assert.ok(agenda.includes('p.status === "nao_realizado" && p.dia <= hoje') && agenda.includes('"Voltar para Realizado"'), "o cartão do Não realizado tem o botão");
  assert.ok(agenda.includes("function voltarParaRealizado(p, ctx, botao, anterior)") && agenda.includes("P.voltarParaRealizado = voltarParaRealizado;"), "a agenda empresta a janela ao caixa");
  assert.ok(agenda.includes('corpo.status === "nao_realizado" && p.status === "realizado"') && agenda.includes('texto: "Desfazer"'), "o aviso do Não realizado oferece Desfazer, só para o que estava contado como Realizado");
  assert.ok(agenda.includes("forma_pagamento: p.forma_pagamento, gorjeta: p.gorjeta"), "o Desfazer devolve a forma de pagamento e a gorjeta que o atendimento tinha");
  const aba = ler("painel-caixa.js");
  const lista = aba.slice(aba.indexOf("function naoRealizadosDoDia"), aba.indexOf("function registrarAtendimento"));
  assert.ok(aba.includes("naoRealizadosDoDia(j),"), "a lista aparece no cartão de como cada atendimento foi pago (caixa aberto)");
  assert.ok(lista.includes('"Não realizados ("') && lista.includes("Voltar para Realizado") && lista.includes("P.voltarParaRealizado(p, contextoDaAgenda(), voltar)"), "cada um tem o botão que desfaz");
  assert.ok(lista.includes('p.motivo === "reagendado" ? "Reagendado" : "Não apareceu"'), "e mostra o motivo");
  assert.ok(ler("painel.css").includes(".cx-nao-lista"), "a lista tem estilo");
});
