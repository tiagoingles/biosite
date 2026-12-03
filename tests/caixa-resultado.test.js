// Resultado do dia na aba Caixa (pedido do Tiago, 03/12): de onde veio cada receita, cada custo e o lucro do dia, e o dia a
// dia do mês com faturamento, custo e lucro de cada dia. A conta é a do Financeiro: cada dia bate com o "Dia" do Financeiro.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const { resultadosPorDia, calcularFinanceiro, taxasDe, FORMAS_PAGAMENTO } = require("../lib/financeiro-calculo");
const { mesDoDiaADia, intervaloDoMes, diaADiaDe } = require("../lib/caixa");

const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const por = (lista) => Object.fromEntries(lista.map((x) => [x.chave, x.valor]));
const D1 = "2026-11-10";
const D2 = "2026-11-11";
const D3 = "2026-11-12";

// Um pouco de tudo em três dias: serviços com comissão, assinante do clube com comissão fixa, mensalidade do clube, pomada
// (preço fixo), prótese (preço variável), sinal de quem faltou, despesa paga pela gaveta, retirada do dono (não é gasto),
// compra de insumo, gasto fixo de R$ 3.000 por mês (R$ 100 por dia) e um fechamento com R$ 2 de sobra.
function dados() {
  return {
    pedidos: [
      { id: "a", dia: D1, status: "realizado", valor: "100.00", comissao_pct: 40, comissao_valor: null },
      { id: "b", dia: D1, status: "realizado", valor: "50.00", comissao_pct: 40, comissao_valor: null },
      { id: "c", dia: D1, status: "realizado", valor: "0.00", comissao_pct: 40, comissao_valor: "15.00", clube_assinante_id: "as1" },
      { id: "d", dia: D2, status: "realizado", valor: "60.00", comissao_pct: 50, comissao_valor: null },
      { id: "e", dia: D2, status: "nao_realizado", valor: "60.00", comissao_pct: 50, sinal_status: "pago", sinal_valor: "20.00" },
    ],
    despesas: [{ id: "x", valor: "3000.00", ativo: true }, { id: "y", valor: "999.00", ativo: false }],
    movimentos: [{ id: "m", tipo: "entrada", valor_total: "45.00", data: D2 }],
    pagamentosClube: [{ id: "pg", valor: "80.00", data: D1 }],
    vendasProdutos: [
      { id: "v1", produto_id: "pomada", dia: D1, quantidade: -2, preco_unit: "35.00", custo_unit: "18.00" },
      { id: "v2", produto_id: "protese", dia: D2, quantidade: -1, preco_unit: "1800.00", custo_unit: "1100.00" },
    ],
    produtosVariaveis: [{ id: "protese", nome: "Prótese Capilar" }],
    retiradasCaixa: [{ id: "r1", valor: "30.00", categoria: "despesa", dia: D1 }, { id: "r2", valor: "200.00", categoria: "dono", dia: D1 }],
    fechamentosCaixa: [{ id: "f1", dia: D1, contado: "152.00", esperado: "150.00" }],
  };
}

test("resultado do dia: cada receita pela fonte, cada custo e o lucro (com a sobra do fechamento)", () => {
  const [d1, d2, d3] = resultadosPorDia(D1, D3, dados());
  assert.deepEqual(por(d1.receitas), { servicos: 150, clube: 80, produtos: 70, protese: 0, sinais: 0 });
  assert.deepEqual(d1.receitas.map((x) => x.qtd), [3, 1, 2, 0, null], "atendimentos, mensalidades, unidades e peças");
  assert.deepEqual(por(d1.custos), { comissoes: 75, custoProdutos: 36, custoProtese: 0, taxasCartao: 0, despesasCaixa: 30, insumos: 0, fixos: 100 }, "a retirada do dono não é custo; o gasto fixo inativo não entra");
  assert.deepEqual([d1.faturamento, d1.custo, d1.diferencaCaixa, d1.lucro, d1.caixaFechado, d1.atendimentos], [300, 241, 2, 61, true, 3]);

  assert.deepEqual(por(d2.receitas), { servicos: 60, clube: 0, produtos: 0, protese: 1800, sinais: 20 }, "a prótese separada dos produtos; o sinal de quem faltou entra");
  assert.deepEqual(por(d2.custos), { comissoes: 30, custoProdutos: 0, custoProtese: 1100, taxasCartao: 0, despesasCaixa: 0, insumos: 45, fixos: 100 });
  assert.deepEqual([d2.faturamento, d2.custo, d2.lucro, d2.caixaFechado], [1880, 1275, 605, false]);

  assert.deepEqual([d3.dia, d3.faturamento, d3.custo, d3.lucro], [D3, 0, 100, -100], "dia sem movimento: só a parte do gasto fixo");
});

test("resultado do dia: bate com o \"Dia\" do Financeiro, dia por dia", () => {
  const d = dados();
  for (const x of resultadosPorDia(D1, D3, d)) {
    const f = calcularFinanceiro(x.dia, d).resumo.dia;
    assert.equal(x.faturamento, f.entradas, `faturamento de ${x.dia}`);
    assert.equal(x.lucro, f.lucro, `lucro de ${x.dia}`);
  }
});

test("taxa da maquininha (opcional): a % de cada operação sai do lucro do dia e do Financeiro; sem taxa, nada muda", () => {
  const d = dados();
  // D1: o corte de R$ 100 no débito e o de R$ 50 no crédito à vista; D2: o corte de R$ 60 e a prótese de R$ 1.800 no parcelado
  d.pedidos[0].forma_pagamento = "debito";
  d.pedidos[1].forma_pagamento = "credito";
  d.pedidos[3].forma_pagamento = "parcelado";
  d.vendasProdutos[1].forma_pagamento = "parcelado";
  assert.deepEqual(resultadosPorDia(D1, D2, d).map((x) => por(x.custos).taxasCartao), [0, 0], "sem taxa informada, nada muda");
  d.taxas = taxasDe({ taxa_debito: "2.00", taxa_credito: "5.00", taxa_parcelado: "10.00" });
  const [d1, d2] = resultadosPorDia(D1, D2, d);
  assert.equal(por(d1.custos).taxasCartao, 4.5, "2% de R$ 100 + 5% de R$ 50");
  assert.equal(por(d2.custos).taxasCartao, 186, "10% de R$ 60 + 10% de R$ 1.800");
  assert.deepEqual([d1.lucro, d2.lucro], [56.5, 419]);
  for (const x of [d1, d2]) assert.equal(x.lucro, calcularFinanceiro(x.dia, d).resumo.dia.lucro, `o Financeiro desconta a mesma taxa em ${x.dia}`);
  assert.deepEqual(taxasDe({ taxa_debito: null, taxa_credito: "4.99" }), { debito: null, credito: 4.99, parcelado: null });
  assert.ok(FORMAS_PAGAMENTO.includes("parcelado"), "crédito parcelado é uma forma de pagamento");
});

test("caixa: o dono salva as taxas da maquininha (vazio = sem taxa); fora de 0 a 30 é recusado", async () => {
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "PATCH", padrao: /rest[/]v1[/]barbearias[?]id=eq[.]/, resposta: { corpo: [] } },
  ]);
  const post = (corpo) => A.chamar(equipe, { metodo: "POST", query: { area: "caixa" }, token: "token-dono", corpo });
  const ok = await post({ acao: "taxas", debito: "1,99", credito: "", parcelado: "9.9%" });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.deepEqual(chamadas.find((c) => c.metodo === "PATCH").corpo, { taxa_debito: 1.99, taxa_credito: null, taxa_parcelado: 9.9 });
  assert.deepEqual(ok.body.taxas, { debito: 1.99, credito: null, parcelado: 9.9 });
  for (const ruim of ["31", "-1", "abc"]) assert.equal((await post({ acao: "taxas", debito: ruim })).statusCode, 400, ruim);
  assert.equal((await A.chamar(equipe, { metodo: "POST", query: { area: "caixa" }, token: "token-bruno", corpo: { acao: "taxas", debito: "2" } })).statusCode, 403, "só o dono");
});

test("dia a dia: mês pedido (nunca depois do mês de hoje), do dia 1 até o fim do mês ou até hoje, o mais recente em cima", () => {
  assert.equal(mesDoDiaADia(undefined, "2026-12-03", "2026-12-03"), "2026-12");
  assert.equal(mesDoDiaADia("2026-11", "2026-12-03", "2026-12-03"), "2026-11");
  assert.equal(mesDoDiaADia("2027-01", "2026-12-03", "2026-12-03"), "2026-12", "mês que ainda não chegou vira o mês de hoje");
  assert.equal(mesDoDiaADia("2026-13", "2026-11-20", "2026-12-03"), "2026-11", "mês inválido: o mês do dia aberto");
  assert.deepEqual(intervaloDoMes("2026-11", "2026-12-03"), { de: "2026-11-01", ate: "2026-11-30" });
  assert.deepEqual(intervaloDoMes("2026-12", "2026-12-03"), { de: "2026-12-01", ate: "2026-12-03" });
  assert.deepEqual(intervaloDoMes("2024-02", "2026-12-03"), { de: "2024-02-01", ate: "2024-02-29" });

  const m = diaADiaDe("2026-11", { de: D1, ate: D3 }, resultadosPorDia(D1, D3, dados()));
  assert.deepEqual(m.dias.map((x) => [x.dia, x.faturamento, x.custo, x.lucro]), [[D3, 0, 100, -100], [D2, 1880, 1275, 605], [D1, 300, 241, 61]]);
  assert.deepEqual(m.total, { faturamento: 2180, custo: 1616, lucro: 566 });
  assert.equal(m.dias[0].receitas, undefined, "a lista leva só os totais de cada dia");
});

// O caixa de hoje no servidor: um corte de R$ 100 no Pix (comissão de 40%) e R$ 3.000 de gasto fixo no mês
function rotas({ semDespesas = false } = {}) {
  const hoje = A.hoje();
  return [
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]/, resposta: { corpo: [{ id: "p1", dia: hoje, status: "realizado", horario: "10:00:00", cliente: "Ana", servico: "Corte", profissional: "Bruno", profissional_id: A.UUIDS.bruno, valor: "100.00", forma_pagamento: "pix", comissao_pct: 40, comissao_valor: null }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]produto_movimentos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixa_movimentos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]/, resposta: { corpo: [] } },
    ...(semDespesas ? [] : [{ metodo: "GET", padrao: /rest[/]v1[/]despesas[?]/, resposta: { corpo: [{ id: "g1", descricao: "Aluguel", categoria: "aluguel", valor: "3000.00", ativo: true }] } }]),
    { metodo: "GET", padrao: /rest[/]v1[/]insumo_movimentos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]clube_pagamentos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]produtos[?]/, resposta: { corpo: [] } },
  ];
}

test("caixa: a tela recebe o resultado do dia e o dia a dia do mês, lidos só do mês", async () => {
  const hoje = A.hoje();
  const chamadas = A.instalarFetch(rotas());
  const r = await A.chamar(equipe, { query: { area: "caixa" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const res = r.body.resultado;
  assert.equal(res.dia, hoje);
  assert.deepEqual([res.faturamento, res.custo, res.lucro], [100, 140, -40], "R$ 100 do corte − R$ 40 de comissão − R$ 100 do gasto fixo do dia");
  assert.deepEqual([por(res.receitas).servicos, por(res.custos).comissoes, por(res.custos).fixos], [100, 40, 100]);
  assert.equal(r.body.total, 100, "a conta da gaveta continua a mesma");
  assert.deepEqual(r.body.taxas, { debito: null, credito: null, parcelado: null }, "sem taxa informada");
  assert.equal(por(res.custos).taxasCartao, 0);

  const m = r.body.diaADia;
  assert.equal(m.mes, hoje.slice(0, 7));
  assert.equal(m.dias.length, Number(hoje.slice(8, 10)), "do dia 1 até hoje");
  assert.equal(m.dias[0].dia, hoje, "o mais recente em cima");
  assert.equal(m.total.faturamento, 100);
  const inicio = hoje.slice(0, 7) + "-01";
  assert.ok(chamadas.some((c) => c.url.includes("/clube_pagamentos?") && c.url.includes(`data=gte.${inicio}&data=lte.${hoje}`)), "lê só o mês");
  assert.ok(chamadas.some((c) => c.url.includes("/insumo_movimentos?") && c.url.includes("tipo=eq.entrada") && c.url.includes(`data=gte.${inicio}`)), "só as compras de insumo do mês");
});

test("caixa: o dia a dia de outro mês, e o resultado continua sendo o do dia aberto", async () => {
  const hoje = A.hoje();
  const [y, mm] = hoje.split("-").map(Number);
  const anterior = new Date(Date.UTC(y, mm - 2, 1)).toISOString().slice(0, 7);
  const chamadas = A.instalarFetch(rotas());
  const r = await A.chamar(equipe, { query: { area: "caixa", mes: anterior }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const iv = intervaloDoMes(anterior, hoje);
  assert.equal(r.body.diaADia.mes, anterior);
  assert.equal(r.body.diaADia.dias.length, Number(iv.ate.slice(8, 10)), "o mês inteiro");
  assert.equal(r.body.resultado.dia, hoje);
  assert.equal(r.body.resultado.faturamento, 100);
  assert.ok(chamadas.some((c) => c.url.includes("/pedidos?") && c.url.includes(`dia=gte.${hoje}&dia=lte.${hoje}`)), "o dia aberto é lido à parte");
});

test("caixa: se a leitura do resultado falhar, o caixa abre do mesmo jeito, sem o resultado", async () => {
  A.instalarFetch(rotas({ semDespesas: true }));
  const r = await A.chamar(equipe, { query: { area: "caixa" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(r.body.resultado, null);
  assert.equal(r.body.diaADia, null);
  assert.equal(r.body.total, 100);
});

test("tela do caixa: cartões do resultado do dia e do dia a dia, com o mês no pedido", () => {
  const js = ler("painel-caixa.js");
  for (const t of ["Resultado de hoje", "= Faturamento", "= Custo", "= Lucro do dia", "= Prejuízo do dia", "Dia a dia", "Mês anterior", "\"&mes=\"", "Taxas da maquininha", "Informar taxas", "Crédito parcelado (%)", "Number.isInteger(n) ? String(n) : n.toFixed(2)"]) assert.ok(js.includes(t), t);
  assert.ok(ler("painel.css").includes(".cx-dia {"), "estilo da tabela do dia a dia");
  assert.ok(ler("painel-comum.js").includes("[\"parcelado\", \"Crédito parcelado\"]"), "o botão Crédito parcelado ao marcar Realizado e ao vender");
  assert.ok(ler("financeiro.html").includes("\"Taxa da maquininha\""), "o Financeiro mostra a taxa como custo");
});

test("janelas: o erro da validação (ex.: taxa acima de 30) aparece dentro da janela, junto dos botões", () => {
  const comum = ler("painel-comum.js");
  assert.ok(comum.includes("var erroEl = h(\"p\", { class: \"dlg-erro\", role: \"alert\", hidden: true });"), "linha de erro dentro da janela");
  assert.ok(comum.includes("h(\"div\", { class: \"dlg-acoes\" }, [erroEl].concat("), "o erro fica junto dos botões, sempre visível");
  assert.ok(comum.includes("erroEl.hidden = !erro;"), "some quando a validação passa");
  assert.ok(!comum.includes("P.toast(erro, \"erro\")"), "o aviso flutuante ficaria atrás da janela aberta");
  assert.ok(ler("painel.css").includes(".dlg-erro {"), "estilo do erro");
});
