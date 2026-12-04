// Fase 55 (pedidos da Dom Manolo, 04/12):
// 1) "No corte infantil com certificado, a porcentagem do barbeiro é sempre em cima de 35,00": o serviço custa R$ 40 e a
//    comissão vale sobre R$ 35 (campo "Comissão sobre (R$)" na lista de preços). Fica gravada em reais (comissao_valor).
// 2) "Uma opção de gorjeta pra o barbeiro": o cliente paga junto, na mesma forma, e ela vai inteira para o barbeiro. Não é
//    receita da barbearia, mas entra na gaveta (dinheiro), na conta de cada forma, na taxa da maquininha e no que falta pagar.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const pedido = require("../api/pedido");
const { comissaoDe, comissaoFixaDe } = require("../lib/comissao");
const { porForma, taxaDaMaquininha, comissoesDoPeriodo, gorjetaDe } = require("../lib/financeiro-calculo");
const { calcularCaixa } = require("../lib/caixa");

const { UUIDS } = A;
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const INFANTIL = "Corte infantil com certificado de 1• corte";
const CATALOGO = [
  { nome: INFANTIL, preco: "40.00", comissao_pct: null, combo: null, comissao_base: "35.00" },
  { nome: "Corte social", preco: "35.00", comissao_pct: null, combo: null, comissao_base: null },
];
const rotaCatalogo = {
  metodo: "GET",
  padrao: /rest[/]v1[/]servicos_precos[?]/,
  resposta: (url) => {
    const m = url.match(/nome=eq[.]([^&]*)/);
    const l = CATALOGO.find((s) => s.nome === (m ? decodeURIComponent(m[1]) : ""));
    return { corpo: l ? [l] : [] };
  },
};

// Realizado (ou Ajustar) de um atendimento, com as rotas do banco simuladas; devolve a resposta e o último PATCH
async function patchDoPedido(atual, corpo, { comissao = "45.00", caixaFechado = false } = {}) {
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: { corpo: [atual] } },
    rotaCatalogo,
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]id=eq[.]/, resposta: { corpo: [{ comissao_pct: comissao }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: { corpo: caixaFechado ? [{ id: "c1" }] : [] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: (u, o, c) => ({ corpo: [{ ...atual, ...c }] }) },
  ]);
  const r = await A.chamar(pedido, { metodo: "PATCH", corpo: { id: UUIDS.pedido, ...corpo }, token: "token-dono" });
  return { r, patch: chamadas.filter((c) => c.metodo === "PATCH").pop() };
}
const confirmado = (extra) => ({ id: UUIDS.pedido, servico: INFANTIL, profissional_id: UUIDS.bruno, dia: A.hoje(), status: "confirmado", valor: null, forma_pagamento: null, gorjeta: null, clube_assinante_id: null, ...extra });

test("comissão sobre valor fixo: a % do barbeiro sobre a base, em reais; sem base, combo ou % não há valor fixo", () => {
  const servico = CATALOGO[0];
  assert.equal(comissaoFixaDe(servico, 45), 15.75, "Cleyton: 45% de R$ 35");
  assert.equal(comissaoFixaDe(servico, 50), 17.5, "Manolo: 50% de R$ 35");
  assert.equal(comissaoFixaDe(servico, 40), 14, "João Vitor: 40% de R$ 35");
  assert.equal(comissaoFixaDe(CATALOGO[1], 45), null, "sem base: a % vale sobre o valor cobrado");
  assert.equal(comissaoFixaDe({ ...servico, partes: [{}, {}] }, 45), null, "no combo a base não vale");
  assert.equal(comissaoFixaDe(servico, null), null, "sem barbeiro, sem comissão");
  // Gravada em reais, não muda quando o valor do atendimento é ajustado
  assert.equal(comissaoDe({ valor: 35, comissao_pct: 45, comissao_valor: 15.75 }), 15.75);
});

test("Realizado do corte infantil com certificado: preço de R$ 40 e comissão sobre R$ 35; com gorjeta", async () => {
  const { r, patch } = await patchDoPedido(confirmado(), { status: "realizado", forma_pagamento: "credito", gorjeta: "10,00" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual([patch.corpo.valor, patch.corpo.comissao_pct, patch.corpo.comissao_valor, patch.corpo.gorjeta], [40, 45, 15.75, 10]);
  // Serviço sem base: não grava valor fixo; no clube, fica a comissão fixa do plano
  const social = await patchDoPedido(confirmado({ servico: "Corte social" }), { status: "realizado", forma_pagamento: "pix" });
  assert.equal(social.patch.corpo.comissao_valor, undefined);
  assert.equal(social.patch.corpo.gorjeta, undefined, "sem gorjeta informada, não mexe");
  const clube = await patchDoPedido(confirmado({ clube_assinante_id: UUIDS.pedido, valor: 0, comissao_valor: "12.00" }), { status: "realizado" });
  assert.equal(clube.patch.corpo.comissao_valor, undefined);
});

test("gorjeta: no cartão presente não há; Ajustar muda só a gorjeta; caixa fechado pede Reabrir; valor inválido é recusado", async () => {
  let x = await patchDoPedido(confirmado(), { status: "realizado", forma_pagamento: "presente", gorjeta: "10" });
  assert.equal(x.r.statusCode, 200);
  assert.equal(x.patch.corpo.gorjeta, null, "o cliente não pagou nada");
  const realizado = confirmado({ status: "realizado", valor: "40.00", forma_pagamento: "dinheiro", gorjeta: null });
  x = await patchDoPedido(realizado, { gorjeta: "12,50" });
  assert.equal(x.r.statusCode, 200, JSON.stringify(x.r.body));
  assert.deepEqual(x.patch.corpo, { gorjeta: 12.5 });
  x = await patchDoPedido(realizado, { gorjeta: "" });
  assert.deepEqual(x.patch.corpo, { gorjeta: null }, "vazio apaga");
  x = await patchDoPedido(realizado, { gorjeta: "5" }, { caixaFechado: true });
  assert.equal(x.r.statusCode, 409);
  assert.match(x.r.body.message, /Reabra o caixa na aba Caixa para corrigir a gorjeta/);
  x = await patchDoPedido(realizado, { gorjeta: "abc" });
  assert.equal(x.r.statusCode, 400);
  x = await patchDoPedido({ ...realizado, gorjeta: "8.00" }, { forma_pagamento: "presente" });
  assert.deepEqual(x.patch.corpo, { forma_pagamento: "presente", gorjeta: null }, "virou presente: a gorjeta sai");
});

test("gorjeta nas contas: entra na forma (gaveta e taxa), não no presente, e soma no que falta pagar ao barbeiro", () => {
  const feitos = [
    { dia: "2026-12-04", status: "realizado", valor: 40, gorjeta: 10, forma_pagamento: "dinheiro", profissional_id: UUIDS.bruno, comissao_pct: 45, comissao_valor: 15.75 },
    { dia: "2026-12-04", status: "realizado", valor: 50, gorjeta: 5, forma_pagamento: "debito", profissional_id: UUIDS.bruno, comissao_pct: 50 },
    { dia: "2026-12-04", status: "realizado", valor: 35, gorjeta: 7, forma_pagamento: "presente", profissional_id: UUIDS.rafael, comissao_pct: 40 },
  ];
  assert.equal(gorjetaDe(feitos[2]), 0, "no presente não há gorjeta");
  const pf = porForma(feitos, []);
  assert.deepEqual([pf.dinheiro, pf.debito, pf.presente], [50, 55, 35]);
  assert.equal(taxaDaMaquininha(pf, { debito: 2, credito: null, parcelado: null }), 1.1, "a taxa vale sobre o débito com a gorjeta");
  const cx = calcularCaixa({ troco: 100 }, [], feitos, []);
  assert.deepEqual([cx.esperado, cx.total, cx.gorjetas], [150, 105, 15], "a gorjeta em dinheiro está na gaveta");
  const c = comissoesDoPeriodo("2026-12-01", "2026-12-31", {
    pedidos: feitos,
    retiradas: [{ dia: "2026-12-04", valor: 20, categoria: "vale", profissional_id: UUIDS.bruno }],
    profissionais: [{ id: UUIDS.bruno, nome: "Bruno", comissao_pct: 45, ativo: true }, { id: UUIDS.rafael, nome: "Rafael", comissao_pct: 40, ativo: true }],
  });
  const bruno = c.profissionais.find((p) => p.id === UUIDS.bruno);
  assert.deepEqual([bruno.faturamento, bruno.comissao, bruno.gorjetas, bruno.pago, bruno.falta], [90, 40.75, 15, 20, 35.75]);
  assert.equal(bruno.dias[0].gorjeta, 15);
  assert.deepEqual([c.total.gorjetas, c.total.falta], [15, 35.75 + 14]);
});

test("Financeiro: Comissão sobre (R$) grava a base; vazio apaga; valor inválido é recusado", async () => {
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "POST", padrao: /rest[/]v1[/]servicos_precos[?]on_conflict/, resposta: (u, o, corpo) => ({ status: 201, corpo: [{ comissao_pct: null, combo: null, ...corpo }] }) },
    rotaCatalogo,
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]barbearia_id=eq[.]/, resposta: { corpo: [] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]barbearia_id=eq[.]/, resposta: { status: 204, corpo: null } },
  ]);
  const salvar = (base) => A.chamar(equipe, { metodo: "POST", query: { area: "financeiro" }, token: "token-dono", corpo: { acao: "salvar-preco", nome: INFANTIL, preco: "40", comissao: "", base } });
  let r = await salvar("35");
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(chamadas.filter((c) => c.metodo === "POST").pop().corpo.comissao_base, 35);
  r = await salvar("");
  assert.equal(chamadas.filter((c) => c.metodo === "POST").pop().corpo.comissao_base, null);
  r = await salvar("abc");
  assert.equal(r.statusCode, 400);
});

test("telas e banco: campos na lista de preços e na janela do pagamento; migração só acrescenta", () => {
  const html = ler("financeiro.html");
  assert.ok(html.includes('el("label", null, "Comissão sobre (R$)")'));
  assert.ok(html.includes('" · gorjetas " + brl(p.gorjetas)'));
  const comum = ler("painel-comum.js");
  assert.ok(comum.includes('"Gorjeta para o barbeiro"') && comum.includes("gorjeta: comGorjeta && g !== gorjetaInicial ? g : undefined"));
  assert.ok(ler("painel-caixa.js").includes('" + gorjeta " + P.brl(p.gorjeta)'));
  assert.ok(ler("lib/precos.js").includes("select=nome,preco,comissao_pct,combo,comissao_base"));
  const sql = ler("supabase/fase55-gorjeta-comissao-base.sql");
  assert.match(sql, /alter table public[.]servicos_precos add column if not exists comissao_base numeric[(]10,2[)]/);
  assert.match(sql, /alter table public[.]pedidos add column if not exists gorjeta numeric[(]10,2[)]/);
  assert.doesNotMatch(sql, /drop column|drop table|delete from|update /i, "só acrescenta");
});
