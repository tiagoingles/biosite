// Fase 52 (pedido da Dom Manolo, decisões do Tiago em 04/12): comissão por serviço. Os serviços que custam mais para a barbearia
// (luzes, platinagem, botox, limpeza de pele...) pagam uma % própria, preenchida em "Comissão (%)" na lista de preços do
// Financeiro. Vazio = vale a % de cada barbeiro. A % fica gravada no atendimento ao marcar Realizado, ao trocar o barbeiro de um
// realizado e ao preencher o valor de um realizado que estava sem preço. O atendimento do clube segue com o valor fixo do plano.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const pedido = require("../api/pedido");
const F = require("../lib/financeiro-calculo");
const { comissaoDe, pctDaComissao } = require("../lib/comissao");

const { UUIDS } = A;
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("qual % vale: a do serviço quando o dono preencheu; vazio ou fora da lista = a do barbeiro; sem barbeiro, nenhuma", () => {
  const bruno = { comissao_pct: "50.00" };
  assert.equal(pctDaComissao({ preco: "120.00", comissao_pct: "20.00" }, bruno), 20);
  assert.equal(pctDaComissao({ preco: "45.00", comissao_pct: null }, bruno), 50);
  assert.equal(pctDaComissao({ preco: "45.00" }, bruno), 50, "linha sem a coluna (antes da fase 52)");
  assert.equal(pctDaComissao(null, bruno), 50, "nome que não está na lista, ex.: dois serviços juntos");
  assert.equal(pctDaComissao({ comissao_pct: "0" }, bruno), 0, "zero também é uma escolha do dono");
  assert.equal(pctDaComissao({ comissao_pct: "20.00" }, null), null);
  // Clube: o valor fixo do plano vale no lugar da %
  assert.equal(comissaoDe({ valor: 120, comissao_pct: 20, comissao_valor: 15 }), 15);
  assert.equal(comissaoDe({ valor: 120, comissao_pct: 20, comissao_valor: null }), 24);
});

// ---------- marcar Realizado ----------
function rotasDoRealizado(estado) {
  return [
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: () => ({ corpo: [estado.atual] }) },
    { metodo: "GET", padrao: /rest[/]v1[/]servicos_precos[?]/, resposta: () => ({ corpo: estado.servico ? [estado.servico] : [] }) },
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]id=eq[.]/, resposta: { corpo: [{ comissao_pct: "50.00" }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: { corpo: [] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: (u, o, corpo) => ({ corpo: [{ ...estado.atual, ...corpo }] }) },
  ];
}
const realizar = (extra) => A.chamar(pedido, { metodo: "PATCH", corpo: { id: UUIDS.pedido, status: "realizado", forma_pagamento: "pix", ...extra }, token: "token-dono" });
const aberto = (extra) => ({ id: UUIDS.pedido, servico: "Luzes", profissional_id: UUIDS.bruno, dia: A.hoje(), status: "confirmado", valor: null, forma_pagamento: null, ...extra });

test("Realizado: grava a % do serviço quando ele tem uma; senão, a do barbeiro", async () => {
  const estado = { atual: aberto(), servico: { preco: "120.00", comissao_pct: "20.00" } };
  let chamadas = A.instalarFetch(rotasDoRealizado(estado));
  let r = await realizar();
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  let patch = chamadas.filter((c) => c.metodo === "PATCH").pop();
  assert.deepEqual([patch.corpo.valor, patch.corpo.comissao_pct], [120, 20], "preço da lista e a % do serviço");
  assert.ok(chamadas.some((c) => c.url.includes("servicos_precos") && c.url.includes("nome=eq.Luzes") && c.url.includes("comissao_pct")));

  // Valor informado no Realizado (preço que variou): a % do serviço continua valendo
  chamadas = A.instalarFetch(rotasDoRealizado(estado));
  r = await realizar({ valor: "150,00" });
  patch = chamadas.filter((c) => c.metodo === "PATCH").pop();
  assert.deepEqual([patch.corpo.valor, patch.corpo.comissao_pct], [150, 20]);

  // Serviço sem % própria: a do barbeiro, como antes
  estado.atual = aberto({ servico: "Corte", valor: 45 });
  estado.servico = { preco: "45.00", comissao_pct: null };
  chamadas = A.instalarFetch(rotasDoRealizado(estado));
  r = await realizar();
  patch = chamadas.filter((c) => c.metodo === "PATCH").pop();
  assert.equal(patch.corpo.comissao_pct, 50);
  assert.equal("valor" in patch.corpo, false, "o valor já gravado no agendamento fica");

  // Dois serviços juntos ("Corte + Luzes") não estão na lista: a % do barbeiro, sem preço inventado
  estado.atual = aberto({ servico: "Corte + Luzes" });
  estado.servico = null;
  chamadas = A.instalarFetch(rotasDoRealizado(estado));
  r = await realizar();
  patch = chamadas.filter((c) => c.metodo === "PATCH").pop();
  assert.deepEqual([patch.corpo.valor, patch.corpo.comissao_pct], [null, 50]);

  // Sem barbeiro no atendimento: sem comissão
  estado.atual = aberto({ profissional_id: null });
  estado.servico = { preco: "120.00", comissao_pct: "20.00" };
  chamadas = A.instalarFetch(rotasDoRealizado(estado));
  r = await realizar();
  patch = chamadas.filter((c) => c.metodo === "PATCH").pop();
  assert.equal(patch.corpo.comissao_pct, null);
});

// ---------- trocar o barbeiro de um realizado ----------
function montarTroca(servico) {
  const estado = { atual: { id: UUIDS.pedido, codigo: "ABCD", servico: "Luzes", profissional: "Bruno", profissional_id: UUIDS.bruno, dia: A.daquiA(-1), horario: "18:00:00", horario_fim: "19:00:00", duracao_min: 60, cliente: "Edu", status: "realizado", valor: 120, comissao_pct: "20.00", forma_pagamento: "pix" } };
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: () => ({ corpo: [estado.atual] }) },
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]barbearia_id=eq[.][^&]+&profissional_id=eq[.]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]servicos_precos[?]/, resposta: { corpo: servico ? [servico] : [] } },
    { padrao: /rest[/]v1[/]profissionais[?]id=eq[.]/, resposta: { corpo: [{ id: UUIDS.rafael, nome: "Rafael", comissao_pct: "40.00" }] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: (u, op, corpo) => { estado.atual = { ...estado.atual, ...corpo }; return { corpo: [estado.atual] }; } },
  ]);
  return { chamadas, trocar: () => A.chamar(pedido, { metodo: "POST", corpo: { acao: "barbeiro", id: UUIDS.pedido, profissionalId: UUIDS.rafael }, token: "token-dono" }) };
}

test("trocar o barbeiro de um realizado: a % do serviço continua; serviço sem % própria fica com a do barbeiro novo", async () => {
  let t = montarTroca({ comissao_pct: "20.00" });
  let r = await t.trocar();
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(t.chamadas.filter((c) => c.metodo === "PATCH").pop().corpo, { profissional_id: UUIDS.rafael, profissional: "Rafael", comissao_pct: 20 });
  t = montarTroca({ comissao_pct: null });
  r = await t.trocar();
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(t.chamadas.filter((c) => c.metodo === "PATCH").pop().corpo.comissao_pct, 40);
});

// ---------- Financeiro: salvar o preço com a comissão ----------
function montarPreco(naLista) {
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "POST", padrao: /rest[/]v1[/]servicos_precos[?]on_conflict/, resposta: (u, o, corpo) => ({ status: 201, corpo: [{ comissao_pct: null, ...naLista, ...corpo }] }) },
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]barbearia_id=eq[.]/, resposta: { corpo: [{ id: UUIDS.bruno, comissao_pct: "50.00" }, { id: UUIDS.rafael, comissao_pct: "40.00" }] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]barbearia_id=eq[.]/, resposta: { status: 204, corpo: null } },
  ]);
  const salvar = (corpo) => A.chamar(equipe, { metodo: "POST", query: { area: "financeiro" }, token: "token-dono", corpo: { acao: "salvar-preco", nome: "Luzes", preco: "120", ...corpo } });
  const gravou = () => chamadas.filter((c) => c.metodo === "POST" && c.url.includes("servicos_precos")).pop().corpo;
  const preencheu = () => chamadas.filter((c) => c.metodo === "PATCH" && c.url.includes("profissional_id=eq.")).map((c) => c.corpo.comissao_pct);
  return { salvar, gravou, preencheu };
}

test("Financeiro: salvar o serviço com Comissão (%) grava a % e preenche os realizados sem preço com ela", async () => {
  let t = montarPreco({});
  let r = await t.salvar({ comissao: "20" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(t.gravou().comissao_pct, 20);
  assert.deepEqual(t.preencheu(), [20, 20], "os dois barbeiros recebem a % do serviço");

  // Vazio = volta a valer a % de cada barbeiro
  t = montarPreco({});
  r = await t.salvar({ comissao: " " });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(t.gravou().comissao_pct, null);
  assert.deepEqual(t.preencheu(), [50, 40]);

  // Sem o campo (o formulário de serviço novo): a % que já estava no banco não muda e vale no preenchimento
  t = montarPreco({ comissao_pct: "20.00" });
  r = await t.salvar({});
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal("comissao_pct" in t.gravou(), false);
  assert.deepEqual(t.preencheu(), [20, 20]);

  // Fora de 0 a 100: recusa sem gravar
  t = montarPreco({});
  for (const errado of ["150", "-5", "vinte"]) {
    r = await t.salvar({ comissao: errado });
    assert.equal(r.statusCode, 400, errado);
    assert.match(r.body.message, /entre 0 e 100%/);
  }
});

test("Financeiro: a lista de preços manda a comissão de cada serviço (vazia = do barbeiro)", () => {
  const j = F.calcularFinanceiro(A.hoje(), { precos: [{ id: "s1", nome: "Corte", preco: "45.00", comissao_pct: null }, { id: "s2", nome: "Luzes", preco: "120.00", comissao_pct: "20.00" }] });
  assert.deepEqual(j.precos.map((p) => [p.nome, p.preco, p.comissao]), [["Corte", 45, null], ["Luzes", 120, 20]]);
});

test("tela e banco: campo Comissão (%) na lista de preços e migração aditiva", () => {
  const html = ler("financeiro.html");
  assert.ok(html.includes('el("label", null, "Comissão (%)")'), "campo com nome visível em cada serviço");
  assert.ok(html.includes('inpC.placeholder = "do barbeiro"'), "vazio = vale a do barbeiro");
  assert.ok(html.includes('enviar("salvar-preco", { nome: p.nome, preco: inp.value, comissao: ehCombo() ? "" : inpC.value, base: ehCombo() ? "" : inpB.value, combo: partes })'));
  assert.ok(ler("lib/financeiro.js").includes("select=id,nome,preco,comissao_pct,combo,comissao_base,simulado"), "o Financeiro lê a coluna nova");
  const sql = ler("supabase/fase52-comissao-por-servico.sql");
  assert.match(sql, /alter table public[.]servicos_precos add column if not exists comissao_pct numeric[(]5,2[)]/);
  assert.doesNotMatch(sql, /drop column|drop table|delete from|update /i, "só acrescenta");
});
