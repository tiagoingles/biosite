// Fase 53 (pedido da Dom Manolo, decisões do Tiago em 04/12): comissão de produtos. O dono salva uma % para todos os produtos
// (inclusive a prótese) no Financeiro; na venda, escolhe "Quem vendeu" (opcional: sem barbeiro, sem comissão) e o barbeiro
// vende em nome dele. A venda grava a % do dia. A comissão do barbeiro = atendimentos + as vendas dele, no Financeiro, no cartão
// de comissões do caixa e no custo "comissões" do resultado. As vendas antigas (sem %) ficam sem comissão.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const F = require("../lib/financeiro-calculo");
const { comissaoDaVenda } = require("../lib/comissao");

const { UUIDS } = A;
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const DIA = "2026-12-04";
const EQUIPE = [{ id: "b1", nome: "Bruno", comissao_pct: 40, ativo: true }, { id: "b2", nome: "Rafael", comissao_pct: 50, ativo: true }];
const PEDIDOS = [{ id: "p1", dia: DIA, status: "realizado", valor: "50", comissao_pct: 40, forma_pagamento: "dinheiro", profissional_id: "b1" }];
const VENDAS = [
  { id: "v1", dia: DIA, produto_id: "pomada", quantidade: -2, preco_unit: "35.00", custo_unit: "18.00", forma_pagamento: "pix", profissional_id: "b1", comissao_pct: "10.00" },
  { id: "v2", dia: DIA, produto_id: "protese", quantidade: -1, preco_unit: "3000.00", custo_unit: "1500.00", forma_pagamento: "pix", profissional_id: "b2", comissao_pct: "10.00" },
  // Venda sem quem vendeu e venda antiga (sem %): sem comissão
  { id: "v3", dia: DIA, produto_id: "pomada", quantidade: -1, preco_unit: "35.00", custo_unit: "18.00", forma_pagamento: "dinheiro", profissional_id: null, comissao_pct: null },
  { id: "v4", dia: DIA, produto_id: "pomada", quantidade: -1, preco_unit: "35.00", custo_unit: "18.00", forma_pagamento: "dinheiro", profissional_id: "b1", comissao_pct: null },
];

test("comissão de uma venda: a % gravada vezes o valor vendido; sem quem vendeu ou sem %, nada", () => {
  assert.deepEqual(VENDAS.map(comissaoDaVenda), [7, 300, 0, 0]);
});

test("resultado e Financeiro: a comissão dos produtos entra no custo comissões e no lucro; a do mês soma na do barbeiro", () => {
  const j = F.calcularFinanceiro(DIA, { pedidos: PEDIDOS, profissionais: EQUIPE, vendasProdutos: VENDAS });
  const d = j.resumo.dia;
  assert.deepEqual([d.comissoes, d.comissoesProdutos], [327, 307], "20 do corte + 7 + 300 das vendas");
  assert.equal(d.lucro, r2(50 + 3140 - 327 - (36 + 1500 + 18 + 18)), "faturamento + produtos − comissões − custo dos produtos");
  const [bruno, rafael] = j.comissoes;
  assert.deepEqual([bruno.comissao, bruno.produtos, rafael.comissao, rafael.produtos], [27, 7, 300, 300]);
});

test("comissão do período (Financeiro e cartão do caixa): serviços + a % das vendas de cada barbeiro, também no dia a dia", () => {
  const r = F.comissoesDoPeriodo(DIA, DIA, { pedidos: PEDIDOS, profissionais: EQUIPE, vendas: VENDAS });
  const [bruno, rafael] = r.profissionais;
  assert.deepEqual([bruno.atendimentos, bruno.comissao, bruno.produtos, bruno.vendas, bruno.falta], [1, 27, 7, 2, 27], "a venda antiga conta como venda, sem comissão");
  assert.deepEqual(bruno.dias, [{ dia: DIA, atendimentos: 1, faturamento: 50, comissao: 27, pago: 0 }]);
  assert.deepEqual([rafael.atendimentos, rafael.comissao, rafael.produtos, rafael.dias.length], [0, 300, 300, 1], "só vendeu: aparece com o dia da venda");
  assert.equal(r.total.comissao, 327);
  // Fora do período, a venda não conta
  assert.equal(F.comissoesDoPeriodo("2026-12-05", "2026-12-05", { pedidos: PEDIDOS, profissionais: EQUIPE, vendas: VENDAS }).total.comissao, 0);
});
function r2(n) { return Math.round(n * 100) / 100; }

// ---------- venda: "Quem vendeu" e a % do dia ----------
const POMADA = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
function montarVenda(pctDaBarbearia) {
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]produtos[?]id=eq[.]/, resposta: { corpo: [{ id: POMADA, nome: "Pomada", ativo: true, preco_variavel: false, preco: "35.00", custo: "18.00", estoque: 10, estoque_minimo: 2 }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]id=eq[.]/, resposta: (url) => ({ corpo: url.includes(UUIDS.rafael) ? [{ id: UUIDS.rafael }] : [] }) },
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]perfil_user_id=eq[.]/, resposta: (url) => ({ corpo: url.includes(UUIDS.donoUser) ? [{ id: UUIDS.bruno }] : url.includes(UUIDS.brunoUser) ? [{ id: UUIDS.bruno }] : [] }) },
    { metodo: "GET", padrao: /rest[/]v1[/]barbearias[?]id=eq[.]/, resposta: { corpo: [{ comissao_produtos: pctDaBarbearia }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: { corpo: [] } },
    { metodo: "POST", padrao: /rest[/]v1[/]rpc[/]produto_movimentar/, resposta: { corpo: { estoque: 9, minimo: 2, cruzou: false, dia: A.hoje() } } },
  ]);
  const vender = (corpo, token = "token-dono") => A.chamar(equipe, { metodo: "POST", query: { area: "produtos" }, token, corpo: { acao: "vender", id: POMADA, quantidade: 1, forma_pagamento: "pix", ...corpo } });
  const rpc = () => chamadas.filter((c) => c.url.includes("produto_movimentar")).pop().corpo.p;
  return { vender, rpc };
}

test("venda: o dono escolhe Quem vendeu e a venda grava a % do dia; sem escolher, sem barbeiro e sem comissão", async () => {
  let t = montarVenda("10.00");
  let r = await t.vender({ profissionalId: UUIDS.rafael });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  assert.deepEqual([t.rpc().profissional_id, t.rpc().comissao_pct], [UUIDS.rafael, 10]);

  t = montarVenda("10.00");
  r = await t.vender({});
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  assert.equal(t.rpc().profissional_id, null, "o dono não escolheu: ninguém vendeu");
  assert.equal("comissao_pct" in t.rpc(), false);

  // Barbearia sem comissão de produtos: guarda quem vendeu, sem %
  t = montarVenda(null);
  r = await t.vender({ profissionalId: UUIDS.rafael });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  assert.deepEqual([t.rpc().profissional_id, "comissao_pct" in t.rpc()], [UUIDS.rafael, false]);
});

test("venda feita pelo barbeiro: fica no nome dele, com a % do dia", async () => {
  const t = montarVenda("10.00");
  const r = await t.vender({ profissionalId: UUIDS.rafael }, "token-bruno");
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  assert.deepEqual([t.rpc().profissional_id, t.rpc().comissao_pct], [UUIDS.bruno, 10], "o barbeiro não escolhe outro barbeiro");
});

// ---------- Financeiro: a % dos produtos ----------
test("Financeiro: salvar a comissão dos produtos (vazio = sem comissão; fora de 0 a 100 recusa)", async () => {
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "PATCH", padrao: /rest[/]v1[/]barbearias[?]id=eq[.]/, resposta: { status: 204, corpo: null } },
  ]);
  const salvar = (pct) => A.chamar(equipe, { metodo: "POST", query: { area: "financeiro" }, token: "token-dono", corpo: { acao: "comissao-produtos", pct } });
  let r = await salvar("10");
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  let patch = chamadas.filter((c) => c.metodo === "PATCH").pop();
  assert.ok(patch.url.includes(UUIDS.barbearia), "só a barbearia do dono");
  assert.deepEqual(patch.corpo, { comissao_produtos: 10 });
  r = await salvar("");
  assert.equal(r.statusCode, 200);
  assert.deepEqual(chamadas.filter((c) => c.metodo === "PATCH").pop().corpo, { comissao_produtos: null });
  const antes = chamadas.filter((c) => c.metodo === "PATCH").length;
  for (const errado of ["150", "-1", "dez"]) {
    r = await salvar(errado);
    assert.equal(r.statusCode, 400, errado);
  }
  assert.equal(chamadas.filter((c) => c.metodo === "PATCH").length, antes, "não grava o que recusou");
  // O barbeiro não mexe no Financeiro
  r = await A.chamar(equipe, { metodo: "POST", query: { area: "financeiro" }, token: "token-bruno", corpo: { acao: "comissao-produtos", pct: "50" } });
  assert.equal(r.statusCode, 403);
});

test("telas e banco: Quem vendeu na venda, campo no Financeiro, produtos na comissão e migração aditiva", () => {
  const agenda = ler("painel-agenda.js");
  assert.ok(agenda.includes('texto: "Ninguém (sem comissão)"'), "vazio = sem comissão");
  assert.ok(agenda.includes('["Quem vendeu (opcional)", vendedor]') && agenda.includes("if (ctx.dono && vendedor.value) corpo.profissionalId = vendedor.value;"));
  const fin = ler("financeiro.html");
  assert.ok(fin.includes('id="comissaoProdutos"') && fin.includes('enviar("comissao-produtos", { pct: v })'));
  assert.ok(fin.includes('(p.produtos ? " (produtos " + brl(p.produtos) + ")" : "")'), "a parte dos produtos na comissão do período");
  assert.ok(ler("painel-caixa.js").includes('(p.produtos ? " (produtos " + P.brl(p.produtos) + ")" : "")'), "e no cartão do caixa");
  assert.ok(ler("lib/caixa.js").includes("vendas: (d.vendasBrutas || []).map((v) => ({ ...v, dia }))"), "o cartão do caixa recebe as vendas do dia");
  const sql = ler("supabase/fase53-comissao-produtos.sql");
  assert.match(sql, /alter table public[.]barbearias add column if not exists comissao_produtos numeric[(]5,2[)]/);
  assert.match(sql, /alter table public[.]produto_movimentos add column if not exists comissao_pct numeric[(]5,2[)]/);
  assert.match(sql, /v_com numeric := nullif[(]p->>'comissao_pct', ''[)]::numeric;/);
  assert.equal((sql.match(/dia, comissao_pct[)]/g) || []).length, 2, "as duas formas de venda gravam a %");
  assert.doesNotMatch(sql, /drop column|drop table|delete from/i, "só acrescenta");
});
