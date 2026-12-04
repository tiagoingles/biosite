// Fase 54 (pedido do Tiago, 04/12): comissão do combo. O valor do atendimento combo se divide entre as partes na proporção do
// preço de cada serviço vendido separado, e cada parte paga a sua %: a do serviço, quando houver (20% no botox); senão, a do
// barbeiro. A % gravada é a média ponderada (6 casas), então a comissão acompanha o valor quando o dono ajusta.
// Exemplo do Tiago: "Botox + corte" de R$ 95 = Botox (sem o corte de cabelo) R$ 65 a 20% + Corte social R$ 35 na % do barbeiro.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const pedido = require("../api/pedido");
const { comissaoDe, pctDaComissao } = require("../lib/comissao");
const { regraDoServico } = require("../lib/precos");

const { UUIDS } = A;
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const BOTOX = "Botox (sem o corte de cabelo)";
const CATALOGO = [
  { nome: BOTOX, preco: "65.00", comissao_pct: "20.00", combo: null },
  { nome: "Corte social", preco: "35.00", comissao_pct: null, combo: null },
  { nome: "Botox + corte", preco: "95.00", comissao_pct: null, combo: [BOTOX, "Corte social"] },
  { nome: "Corte de cabelo degradê", preco: "33.00", comissao_pct: null, combo: null },
  { nome: "Colocação de Prótese Capilar", preco: "400.00", comissao_pct: "20.00", combo: null },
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
const manolo = { comissao_pct: "50.00" };

test("combo: cada parte paga a sua %, na proporção do preço de cada uma vendida separada", async () => {
  A.instalarFetch([rotaCatalogo]);
  const botox = await regraDoServico(UUIDS.barbearia, "Botox + corte");
  assert.deepEqual(botox.partes.map((p) => [p.nome, p.preco]), [[BOTOX, 65], ["Corte social", 35]]);
  assert.equal(Number(botox.preco), 95, "o combo da lista tem o preço dele");
  const pct = pctDaComissao(botox, manolo);
  assert.equal(pct, 30.5, "(65 × 20% + 35 × 50%) ÷ 100");
  // R$ 61,75 a 20% (12,35) + R$ 33,25 a 50% (16,625): a soma das partes, com no máximo 1 centavo de arredondamento
  const comissao = comissaoDe({ valor: 95, comissao_pct: pct });
  assert.ok(Math.abs(comissao - (12.35 + 16.625)) < 1e-9);
  assert.ok(Math.abs(Math.round(comissao * 100) / 100 - 28.98) <= 0.01);
  // A % própria da linha não vale no combo
  assert.equal(pctDaComissao({ ...botox, comissao_pct: "10.00" }, manolo), 30.5);
});

test("o mesmo combo com barbeiros de % diferentes: só a parte sem % própria muda", async () => {
  A.instalarFetch([rotaCatalogo]);
  const botox = await regraDoServico(UUIDS.barbearia, "Botox + corte");
  assert.deepEqual([manolo, { comissao_pct: 45 }, { comissao_pct: "40.00" }].map((b) => pctDaComissao(botox, b)), [30.5, 28.75, 27]);
  assert.equal(pctDaComissao(botox, null), null, "sem barbeiro, sem comissão");
});

test("nome 'A + B' fora da lista, com as partes na lista, conta como combo sozinho (preço = soma das partes)", async () => {
  A.instalarFetch([rotaCatalogo]);
  const r = await regraDoServico(UUIDS.barbearia, "Corte de cabelo degradê + Colocação de Prótese Capilar");
  assert.deepEqual([r.preco, r.partes.length], [433, 2]);
  const pct = pctDaComissao(r, manolo);
  assert.equal(pct, 22.286374, "(33 × 50% + 400 × 20%) ÷ 433, com 6 casas");
  const exata = 50 * (33 * 0.5 + 400 * 0.2) / 433;
  assert.ok(Math.abs(comissaoDe({ valor: 50, comissao_pct: pct }) - exata) < 0.0001, "R$ 11,14, como a conta parte a parte");
  // Uma parte fora da lista: serviço comum (a % do barbeiro)
  assert.equal(await regraDoServico(UUIDS.barbearia, "Corte social + Hidratação"), null);
  assert.equal(pctDaComissao(null, manolo), 50);
  // Serviço comum da lista: sem partes
  assert.equal((await regraDoServico(UUIDS.barbearia, "Corte social")).partes, undefined);
});

test("valor ajustado mantém a proporção: a comissão acompanha o valor", () => {
  const pct = 30.5;
  for (const valor of [95, 80, 120]) {
    const partes = (valor * 65 / 100) * 0.2 + (valor * 35 / 100) * 0.5;
    assert.ok(Math.abs(comissaoDe({ valor, comissao_pct: pct }) - partes) < 1e-9, String(valor));
  }
});

test("Realizado do combo grava a % ponderada e o preço do combo", async () => {
  const atual = { id: UUIDS.pedido, servico: "Botox + corte", profissional_id: UUIDS.bruno, dia: A.hoje(), status: "confirmado", valor: null, forma_pagamento: null };
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: { corpo: [atual] } },
    rotaCatalogo,
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]id=eq[.]/, resposta: { corpo: [{ comissao_pct: "50.00" }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: { corpo: [] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: (u, o, corpo) => ({ corpo: [{ ...atual, ...corpo }] }) },
  ]);
  const r = await A.chamar(pedido, { metodo: "PATCH", corpo: { id: UUIDS.pedido, status: "realizado", forma_pagamento: "pix" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const patch = chamadas.filter((c) => c.metodo === "PATCH").pop();
  assert.deepEqual([patch.corpo.valor, patch.corpo.comissao_pct], [95, 30.5]);
});

test("Financeiro: Combo de grava as partes (2 a 4, da lista) e preenche os realizados sem preço com a % ponderada", async () => {
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "POST", padrao: /rest[/]v1[/]servicos_precos[?]on_conflict/, resposta: (u, o, corpo) => ({ status: 201, corpo: [{ comissao_pct: null, combo: null, ...corpo }] }) },
    rotaCatalogo,
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]barbearia_id=eq[.]/, resposta: { corpo: [{ id: UUIDS.bruno, comissao_pct: "50.00" }, { id: UUIDS.rafael, comissao_pct: "40.00" }] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]barbearia_id=eq[.]/, resposta: { status: 204, corpo: null } },
  ]);
  const salvar = (combo) => A.chamar(equipe, { metodo: "POST", query: { area: "financeiro" }, token: "token-dono", corpo: { acao: "salvar-preco", nome: "Botox + corte", preco: "95", comissao: "", combo } });
  let r = await salvar([BOTOX, "Corte social"]);
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(chamadas.filter((c) => c.metodo === "POST").pop().corpo.combo, [BOTOX, "Corte social"]);
  assert.deepEqual(chamadas.filter((c) => c.metodo === "PATCH" && c.url.includes("profissional_id=eq.")).map((c) => c.corpo.comissao_pct), [30.5, 27]);
  r = await salvar([]);
  assert.equal(r.statusCode, 200);
  assert.equal(chamadas.filter((c) => c.metodo === "POST").pop().corpo.combo, null, "desmarcar tudo = não é mais combo");
  for (const errado of [["Corte social"], ["Corte social", "Não existe"], ["Botox + corte", "Corte social"], ["a", "b", "c", "d", "e"]]) {
    r = await salvar(errado);
    assert.equal(r.statusCode, 400, JSON.stringify(errado));
  }
});

test("tela e banco: Combo de na lista de preços e migração (coluna nova e % com 6 casas)", () => {
  const html = ler("financeiro.html");
  assert.ok(html.includes('"Combo de… (opcional)"') && html.includes("<b>Combo de</b>"));
  assert.ok(html.includes('inpC.placeholder = ehCombo() ? "proporcional" : "do barbeiro"'), "no combo, a % própria não vale");
  const sql = ler("supabase/fase54-comissao-combo.sql");
  assert.match(sql, /alter table public[.]servicos_precos add column if not exists combo text\[\]/);
  assert.match(sql, /alter table public[.]pedidos alter column comissao_pct type numeric[(]9,6[)]/);
  assert.doesNotMatch(sql, /drop column|drop table|delete from/i);
});
