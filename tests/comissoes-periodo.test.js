// Comissão de cada barbeiro por período (pedido do Tiago, 03/12): o dono vê quanto vai pagar por dia, semana, mês ou de tal a
// tal dia, e o que já foi pago pela gaveta (retirada "Pagar barbeiro") desconta. O caixa mostra a do dia (tests/caixa.test.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const { comissoesDoPeriodo } = require("../lib/financeiro-calculo");

const { UUIDS } = A;
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("comissão do período: realizados no período menos o que foi pago pela gaveta; dia a dia; quem saiu só com movimento", () => {
  const pedidos = [
    { id: "p1", dia: "2026-12-01", status: "realizado", valor: "50", comissao_pct: "40", profissional_id: "b1" },
    { id: "p2", dia: "2026-12-02", status: "realizado", valor: "60", comissao_pct: "40", profissional_id: "b1" },
    { id: "p3", dia: "2026-12-02", status: "realizado", valor: "0", comissao_pct: "40", comissao_valor: "15", profissional_id: "b1" },
    { id: "p4", dia: "2026-12-02", status: "confirmado", valor: "99", comissao_pct: "40", profissional_id: "b1" },
    { id: "p5", dia: "2026-11-30", status: "realizado", valor: "100", comissao_pct: "40", profissional_id: "b1" },
    { id: "p6", dia: "2026-12-03", status: "realizado", valor: "40", comissao_pct: "50", profissional_id: "b2" },
    { id: "p7", dia: "2026-12-01", status: "realizado", valor: "30", comissao_pct: "50", profissional_id: "b3" },
    { id: "p8", dia: "2026-12-01", status: "realizado", valor: "30", comissao_pct: "50", profissional_id: null },
  ];
  const retiradas = [
    { valor: "30", categoria: "vale", profissional_id: "b1", dia: "2026-12-02" },
    { valor: "100", categoria: "despesa", profissional_id: null, dia: "2026-12-02" },
    { valor: "50", categoria: "vale", profissional_id: "b2", dia: "2026-12-03" },
    { valor: "10", categoria: "vale", profissional_id: "b1", dia: "2026-11-29" },
    { valor: "10", categoria: null, profissional_id: "b1", dia: "2026-12-02" },
  ];
  const profissionais = [
    { id: "b1", nome: "Bruno", comissao_pct: "40", ativo: true },
    { id: "b2", nome: "Rafael", comissao_pct: 50 },
    { id: "b3", nome: "Saiu", comissao_pct: 50, ativo: false },
    { id: "b4", nome: "Saiu sem nada", comissao_pct: 50, ativo: false },
    { id: "b5", nome: "Novo", comissao_pct: null, ativo: true },
  ];
  const r = comissoesDoPeriodo("2026-12-01", "2026-12-03", { pedidos, retiradas, profissionais });
  assert.deepEqual(r.profissionais.map((p) => p.id), ["b1", "b2", "b3", "b5"], "quem saiu da equipe só aparece se trabalhou ou recebeu no período");
  const [bruno, rafael, saiu, novo] = r.profissionais;
  assert.deepEqual([bruno.atendimentos, bruno.faturamento, bruno.comissao, bruno.pago, bruno.falta], [3, 110, 59, 30, 29],
    "20 + 24 + 15 fixos do clube; o confirmado e o dia fora do período não contam; só a retirada para o barbeiro desconta");
  assert.deepEqual(bruno.dias, [
    { dia: "2026-12-01", atendimentos: 1, faturamento: 50, comissao: 20, pago: 0 },
    { dia: "2026-12-02", atendimentos: 2, faturamento: 60, comissao: 39, pago: 30 },
  ]);
  assert.deepEqual([rafael.comissao, rafael.pago, rafael.falta], [20, 50, -30], "pagou mais que a comissão do período (adiantamento ou outros dias)");
  assert.deepEqual([saiu.ativo, saiu.comissao], [false, 15]);
  assert.deepEqual([novo.comissaoPct, novo.atendimentos, novo.falta, novo.dias], [null, 0, 0, []]);
  assert.deepEqual(r.total, { atendimentos: 5, faturamento: 180, comissao: 94, pago: 80, falta: 14 });
});

test("comissão do período: pagamento fora da gaveta (Pix ou dinheiro, fase 50) desconta igual ao da gaveta e aparece na lista", () => {
  const r = comissoesDoPeriodo("2026-12-01", "2026-12-07", {
    pedidos: [{ id: "p1", dia: "2026-12-02", status: "realizado", valor: "100", comissao_pct: "40", profissional_id: "b1" }],
    retiradas: [{ id: "m1", valor: "10", categoria: "vale", profissional_id: "b1", dia: "2026-12-02", motivo: "" }],
    pagamentosFora: [
      { id: "f1", valor: "20", profissional_id: "b1", dia: "2026-12-05", forma: "pix", motivo: "Semana" },
      { id: "f2", valor: "5", profissional_id: "b1", dia: "2026-12-03", forma: "dinheiro", motivo: "" },
      { id: "f3", valor: "99", profissional_id: "b1", dia: "2026-11-30", forma: "pix", motivo: "" },
    ],
    profissionais: [{ id: "b1", nome: "Bruno", comissao_pct: 40 }],
  });
  const [bruno] = r.profissionais;
  assert.deepEqual([bruno.comissao, bruno.pago, bruno.falta], [40, 35, 5], "o Pix de fora do período não conta");
  assert.deepEqual(bruno.pagamentos.map((m) => [m.id, m.dia, m.valor, m.forma, m.motivo]), [["f1", "2026-12-05", 20, "pix", "Semana"], ["f2", "2026-12-03", 5, "dinheiro", ""], ["m1", "2026-12-02", 10, "gaveta", ""]]);
  assert.deepEqual(bruno.dias.map((d) => [d.dia, d.pago]), [["2026-12-02", 10], ["2026-12-03", 5], ["2026-12-05", 20]]);
});

test("pagar barbeiro pelo Financeiro, fora da gaveta: confere barbeiro, valor e dia; grava Pix ou dinheiro; apaga só da própria barbearia", async () => {
  const PAG = "a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0";
  const OUTRO = "f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0";
  const chamadas = A.instalarFetch([
    { metodo: "GET", padrao: /\/rest\/v1\/profissionais\?id=eq\./, resposta: (u) => ({ corpo: u.includes(UUIDS.bruno) && u.includes(UUIDS.barbearia) ? [{ id: UUIDS.bruno }] : [] }) },
    { metodo: "POST", padrao: /\/rest\/v1\/comissao_pagamentos$/, resposta: { status: 201 } },
    { metodo: "DELETE", padrao: /\/rest\/v1\/comissao_pagamentos\?/, resposta: (u) => ({ corpo: u.includes(PAG) ? [{ id: PAG }] : [] }) },
    ...A.rotasDeConta(),
  ]);
  const post = (corpo, token = "token-dono") => A.chamar(equipe, { metodo: "POST", query: { area: "financeiro" }, token, corpo });
  let r = await post({ acao: "pagar-barbeiro", profissionalId: UUIDS.bruno, valor: "1.234,50", forma: "pix", dia: A.daquiA(-2), motivo: "Semana" });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  const gravado = chamadas.find((c) => c.metodo === "POST" && /comissao_pagamentos$/.test(c.url)).corpo;
  assert.deepEqual(gravado, { barbearia_id: UUIDS.barbearia, profissional_id: UUIDS.bruno, dia: A.daquiA(-2), valor: 1234.5, forma: "pix", motivo: "Semana" });
  const erradas = [
    [{ profissionalId: UUIDS.bruno, valor: "0" }, 400],
    [{ profissionalId: UUIDS.bruno, valor: "50", dia: A.daquiA(1) }, 400],
    [{ profissionalId: "x", valor: "50" }, 400],
    [{ profissionalId: OUTRO, valor: "50" }, 404],
  ];
  for (const [corpo, status] of erradas) assert.equal((await post({ acao: "pagar-barbeiro", ...corpo })).statusCode, status, JSON.stringify(corpo));
  r = await post({ acao: "apagar-pagamento", id: PAG });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const apagou = chamadas.find((c) => c.metodo === "DELETE").url;
  assert.ok(apagou.includes(`id=eq.${PAG}&barbearia_id=eq.${UUIDS.barbearia}`), apagou);
  assert.equal((await post({ acao: "apagar-pagamento", id: OUTRO })).statusCode, 404);
  assert.equal((await post({ acao: "pagar-barbeiro", profissionalId: UUIDS.bruno, valor: "50" }, "token-bruno")).statusCode, 403, "só o dono paga");
});

test("comissões no Financeiro: só o dono; as datas são conferidas; o período para em hoje; lê só realizados e pagamentos a barbeiros", async () => {
  const hoje = A.hoje();
  const lista = (corpo) => ({ corpo });
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { padrao: /\/rest\/v1\/pedidos\?barbearia_id=eq\./, resposta: lista([{ id: "p1", dia: hoje, status: "realizado", valor: "40", comissao_pct: "40", comissao_valor: null, profissional_id: UUIDS.bruno }]) },
    { padrao: /\/rest\/v1\/caixa_movimentos\?barbearia_id=eq\./, resposta: lista([{ id: "m1", valor: "10", categoria: "vale", profissional_id: UUIDS.bruno, dia: hoje }]) },
    { padrao: /\/rest\/v1\/profissionais\?barbearia_id=eq\./, resposta: lista([{ id: UUIDS.bruno, nome: "Bruno", comissao_pct: "40", ativo: true }]) },
    { padrao: /\/rest\/v1\/comissao_pagamentos\?barbearia_id=eq\./, resposta: lista([{ id: "f1", valor: "5", profissional_id: UUIDS.bruno, dia: hoje, forma: "pix", motivo: "" }]) },
    // Vendas de produto com quem vendeu (fase 53): nenhuma no período
    { padrao: /\/rest\/v1\/produto_movimentos\?barbearia_id=eq\./, resposta: lista([]) },
  ]);
  const ver = (de, ate, token = "token-dono") => A.chamar(equipe, { query: { area: "financeiro", comissoes: "1", de, ate }, token });
  const semana = A.daquiA(-6);
  let r = await ver(semana, A.daquiA(5));
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.de, r.body.ate], [semana, hoje], "depois de hoje ainda não há atendimento: o período para em hoje");
  assert.deepEqual([r.body.total.comissao, r.body.total.pago, r.body.total.falta], [16, 15, 1], "10 pela gaveta + 5 por Pix");
  const pix = chamadas.find((c) => /comissao_pagamentos\?/.test(c.url)).url;
  assert.ok(pix.includes(`barbearia_id=eq.${UUIDS.barbearia}&dia=gte.${semana}&dia=lte.${hoje}`), pix);
  const url = (re) => chamadas.find((c) => re.test(c.url)).url;
  assert.ok(url(/pedidos\?/).includes(`barbearia_id=eq.${UUIDS.barbearia}&dia=gte.${semana}&dia=lte.${hoje}&status=eq.realizado`), url(/pedidos\?/));
  assert.ok(url(/caixa_movimentos\?/).includes(`barbearia_id=eq.${UUIDS.barbearia}&tipo=eq.retirada&categoria=eq.vale&dia=gte.${semana}&dia=lte.${hoje}`), url(/caixa_movimentos\?/));
  const erradas = [
    ["", hoje, /as duas datas/],
    [hoje, "2026-13-40", /as duas datas/],
    [hoje, A.daquiA(-1), /Troque as datas/],
    [A.daquiA(1), A.daquiA(2), /ainda não começou/],
    [A.daquiA(-400), hoje, /até 1 ano/],
  ];
  for (const [de, ate, msg] of erradas) {
    r = await ver(de, ate);
    assert.equal(r.statusCode, 400, `${de} a ${ate}`);
    assert.match(r.body.message, msg);
  }
  assert.equal((await ver(hoje, hoje, "token-bruno")).statusCode, 403, "a comissão de todos é só do dono");
});

test("tela do Financeiro: período das comissões (hoje, semana, mês, mês passado ou de tal a tal dia) e o dia a dia de cada barbeiro", () => {
  const fin = ler("financeiro.html");
  for (const t of ['["hoje", "Hoje"]', '["semana", "Esta semana"]', '["mes", "Este mês"]', '["passado", "Mês passado"]', 'id="comDe"', 'id="comAte"', 'id="comVer"',
    '"&comissoes=1&de="', "\"Dia a dia\"", "Falta pagar ", "Pago a mais ", 'location.hash === "#comissoes"']) assert.ok(fin.includes(t), "financeiro.html: " + t);
  // Pagar pelo Financeiro (pedido do Tiago, 03/12): pela gaveta vira a retirada do caixa aberto; fora dela, Pix ou dinheiro
  for (const t of ['"Pagar " + brl(p.falta)', "Registrar pagamento", "Pix ou transferência", "Dinheiro fora da gaveta", '"Dinheiro da gaveta (caixa de "',
    'acao: "movimento", tipo: "retirada", categoria: "vale", dia: caixaAbertoDia', 'enviar("pagar-barbeiro"', 'enviar("apagar-pagamento"',
    "caixaAbertoDia = c && !c.fechado_em ? j.dia : j.abertoAntes || null;"]) assert.ok(fin.includes(t), "financeiro.html: " + t);
});
