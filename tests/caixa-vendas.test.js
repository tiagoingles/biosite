// Vendas de produto e valor dos atendimentos pela aba Caixa (fase 49, pedido do Tiago, 03/12): o caixa lista as vendas do dia;
// com o caixa aberto, o dono registra uma venda esquecida, ajusta o valor e a forma ou desfaz uma venda, e ajusta o valor que o
// cliente de fato pagou em cada atendimento.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const equipe = require("../api/equipe");

const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const POMADA = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const PROTESE = "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4";
const VENDA = "e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5";
const VENDA_PROTESE = "f6f6f6f6-f6f6-4f6f-8f6f-f6f6f6f6f6f6";
const CLIENTE = "c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3";
const OUTRA = "99999999-9999-4999-8999-999999999999";

const produtos = [{ id: POMADA, nome: "Pomada", preco_variavel: false }, { id: PROTESE, nome: "Prótese Capilar", preco_variavel: true }];
function vendas(hoje) {
  return [
    { id: VENDA, produto_id: POMADA, tipo: "venda", quantidade: -2, preco_unit: "35.00", custo_unit: "18.00", forma_pagamento: "dinheiro", cliente_id: CLIENTE, profissional_id: A.UUIDS.bruno, criado_em: hoje + "T13:05:00Z", dia: hoje },
    { id: VENDA_PROTESE, produto_id: PROTESE, tipo: "venda", quantidade: -1, preco_unit: "1100.00", custo_unit: "450.00", forma_pagamento: "pix", cliente_id: null, profissional_id: null, criado_em: hoje + "T15:00:00Z", dia: hoje },
  ];
}
const doId = (lista, u) => lista.filter((x) => u.includes("id=eq." + x.id));

test("caixa: lista as vendas de produto do dia, com produto, unidades, valor, forma, cliente e quem vendeu", async () => {
  const hoje = A.hoje();
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]produto_movimentos[?]/, resposta: { corpo: vendas(hoje) } },
    { metodo: "GET", padrao: /rest[/]v1[/]produtos[?]/, resposta: { corpo: produtos } },
    { metodo: "GET", padrao: /rest[/]v1[/]clientes[?]/, resposta: { corpo: [{ id: CLIENTE, nome: "Ana Souza" }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]/, resposta: { corpo: [{ id: A.UUIDS.bruno, nome: "Bruno", ativo: true }] } },
    { metodo: "GET", padrao: /rest[/]v1[/](caixa_movimentos|despesas|insumo_movimentos|clube_pagamentos)[?]/, resposta: { corpo: [] } },
  ]);
  const r = await A.chamar(equipe, { query: { area: "caixa" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.vendas, [
    { id: VENDA, produto: "Pomada", variavel: false, unidades: 2, precoUnit: 35, custoUnit: null, valor: 70, forma_pagamento: "dinheiro", cliente: "Ana Souza", criado_em: hoje + "T13:05:00Z", profissional: "Bruno" },
    { id: VENDA_PROTESE, produto: "Prótese Capilar", variavel: true, unidades: 1, precoUnit: 1100, custoUnit: 450, valor: 1100, forma_pagamento: "pix", cliente: "", criado_em: hoje + "T15:00:00Z", profissional: "" },
  ]);
  assert.deepEqual([r.body.entradas.dinheiro, r.body.entradas.pix, r.body.total], [70, 1100, 1170], "a conta da gaveta continua igual");
  assert.ok(chamadas.some((c) => c.url.includes("/produtos?") && c.url.includes(`id=in.(${POMADA},${PROTESE})`)), "lê só os produtos vendidos no dia");

  // Se a leitura dos nomes falhar, o caixa abre do mesmo jeito: a venda aparece como "Produto", sem o cliente
  A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]produto_movimentos[?]/, resposta: { corpo: vendas(hoje).slice(0, 1) } },
    { metodo: "GET", padrao: /rest[/]v1[/](caixas|pedidos|caixa_movimentos|profissionais)[?]/, resposta: { corpo: [] } },
  ]);
  const semNomes = await A.chamar(equipe, { query: { area: "caixa" }, token: "token-dono" });
  assert.equal(semNomes.statusCode, 200, JSON.stringify(semNomes.body));
  assert.deepEqual([semNomes.body.vendas[0].produto, semNomes.body.vendas[0].cliente, semNomes.body.vendas[0].valor], ["Produto", "", 70]);
});

// Ajustar e desfazer: a venda, o produto e o caixa do dia (aberto ou fechado)
function rotasDoAjuste(estado) {
  const hoje = A.hoje();
  return [
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]produto_movimentos[?]id=eq[.]/, resposta: (u) => ({ corpo: doId(vendas(hoje), u) }) },
    { metodo: "GET", padrao: /rest[/]v1[/]produtos[?]id=eq[.]/, resposta: (u) => ({ corpo: doId(produtos, u) }) },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: () => ({ corpo: [{ fechado_em: estado.fechado ? hoje + "T22:00:00Z" : null }] }) },
    { metodo: "PATCH", padrao: /rest[/]v1[/]produto_movimentos[?]id=eq[.]/, resposta: { corpo: [] } },
    { metodo: "POST", padrao: /rest[/]v1[/]rpc[/]produto_desfazer_venda/, resposta: () => ({ corpo: estado.sumiu ? { erro: "venda" } : { produto: "Pomada", unidades: 2, estoque: 7 } }) },
  ];
}
const post = (corpo, token = "token-dono") => A.chamar(equipe, { metodo: "POST", query: { area: "produtos" }, token, corpo });

test("ajustar venda: o dono muda o valor pago por unidade e a forma; na prótese, também o custo", async () => {
  const estado = { fechado: false };
  const chamadas = A.instalarFetch(rotasDoAjuste(estado));
  const ok = await post({ acao: "ajustar-venda", id: VENDA, forma_pagamento: "pix", preco: "30,00" });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  const patch = chamadas.filter((c) => c.metodo === "PATCH");
  assert.equal(patch.length, 1);
  assert.deepEqual(patch[0].corpo, { forma_pagamento: "pix", preco_unit: 30 });
  assert.ok(patch[0].url.includes(`id=eq.${VENDA}&barbearia_id=eq.${A.UUIDS.barbearia}&tipo=eq.venda`), "só a venda desta barbearia");
  assert.deepEqual(ok.body, { ok: true, produto: "Pomada", unidades: 2, valor: 60, forma_pagamento: "pix" }, "2 unidades de R$ 30");

  const protese = await post({ acao: "ajustar-venda", id: VENDA_PROTESE, forma_pagamento: "credito", preco: "1.200,00", custo: "500" });
  assert.equal(protese.statusCode, 200, JSON.stringify(protese.body));
  assert.deepEqual(chamadas.filter((c) => c.metodo === "PATCH")[1].corpo, { forma_pagamento: "credito", preco_unit: 1200, custo_unit: 500 });
  assert.equal(protese.body.valor, 1200);

  const antes = chamadas.filter((c) => c.metodo === "PATCH").length;
  for (const [corpo, status, nome] of [
    [{ id: VENDA, forma_pagamento: "cheque" }, 400, "forma que não existe"],
    [{ id: VENDA, preco: "abc" }, 400, "valor inválido"],
    [{ id: VENDA, preco: "-5" }, 400, "valor negativo"],
    [{ id: VENDA, custo: "10" }, 400, "custo só na prótese"],
    [{ id: VENDA }, 400, "nada para ajustar"],
    [{ id: OUTRA, preco: "10" }, 404, "venda de outra barbearia ou que não existe"],
    [{ id: "abc", preco: "10" }, 404, "id inválido"],
  ]) assert.equal((await post({ acao: "ajustar-venda", ...corpo })).statusCode, status, nome);
  assert.equal((await post({ acao: "ajustar-venda", id: VENDA, preco: "10" }, "token-bruno")).statusCode, 403, "só o dono");
  estado.fechado = true;
  const fechado = await post({ acao: "ajustar-venda", id: VENDA, preco: "10" });
  assert.equal(fechado.statusCode, 409);
  assert.match(fechado.body.message, /já foi fechado\. Reabra o caixa desse dia \(aba Caixa\) para ajustar a venda\./);
  assert.equal(chamadas.filter((c) => c.metodo === "PATCH").length, antes, "nada recusado chega a gravar");
});

test("desfazer venda: a venda sai e o estoque volta (de uma vez, no banco); com o caixa do dia fechado, reabre antes", async () => {
  const estado = { fechado: false, sumiu: false };
  const chamadas = A.instalarFetch(rotasDoAjuste(estado));
  const ok = await post({ acao: "desfazer-venda", id: VENDA });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  const rpc = chamadas.filter((c) => c.url.includes("/rpc/produto_desfazer_venda"));
  assert.equal(rpc.length, 1);
  assert.deepEqual(rpc[0].corpo, { p: { barbearia_id: A.UUIDS.barbearia, movimento_id: VENDA } });
  assert.deepEqual(ok.body, { ok: true, produto: "Pomada", unidades: 2, estoque: 7 });

  assert.equal((await post({ acao: "desfazer-venda", id: OUTRA })).statusCode, 404, "venda que não existe");
  assert.equal((await post({ acao: "desfazer-venda", id: VENDA }, "token-bruno")).statusCode, 403, "só o dono");
  estado.sumiu = true;
  assert.equal((await post({ acao: "desfazer-venda", id: VENDA })).statusCode, 404, "outra pessoa já desfez");
  estado.sumiu = false;
  estado.fechado = true;
  const fechado = await post({ acao: "desfazer-venda", id: VENDA });
  assert.equal(fechado.statusCode, 409);
  assert.match(fechado.body.message, /Reabra o caixa desse dia \(aba Caixa\) para desfazer a venda\./);
  assert.equal(chamadas.filter((c) => c.url.includes("/rpc/produto_desfazer_venda")).length, 2, "com o caixa fechado, o banco nem é chamado");

  const sql = ler("supabase/fase49-desfazer-venda.sql");
  assert.ok(sql.includes("create or replace function public.produto_desfazer_venda(p jsonb)"), "função nova, só acrescenta");
  assert.ok(sql.includes("for update;") && sql.includes("delete from produto_movimentos where id = m.id;"), "trava a venda e o produto e apaga a venda");
  assert.ok(sql.includes("update produtos set estoque = estoque + abs(m.quantidade)"), "as unidades voltam para o estoque");
  assert.ok(sql.includes("if r.preco_variavel then"), "prótese não usa estoque");
  assert.ok(sql.includes("grant execute on function public.produto_desfazer_venda(jsonb) to service_role;") && sql.includes("from public, anon, authenticated;"), "só o servidor chama");
});

test("tela do caixa: vendas do dia com Registrar venda, Ajustar e Desfazer venda; atendimento com o valor que o cliente pagou", () => {
  const js = ler("painel-caixa.js");
  for (const t of [
    "Vendas de produtos", "Registrar venda", "P.venderProduto(contextoDaAgenda(), { dia: j.dia })", "el.vendas.hidden = !c || !!c.fechado_em",
    "Ajustar venda", "Desfazer venda", "acao: \"ajustar-venda\"", "acao: \"desfazer-venda\"", "Valor de cada unidade (R$)", "Pegou por, o custo (R$)",
    "P.perguntarForma(\"Como o cliente pagou?\", detalhe, { valor: p.valor, gorjeta: p.gorjeta })", "if (r.valor !== undefined) corpo.valor = r.valor;", "O cliente pagou outro valor ou marcou a forma errada? Toque em Ajustar.",
  ]) assert.ok(js.includes(t), t);
  const ag = ler("painel-agenda.js");
  assert.ok(ag.includes("opcoes.dia && opcoes.dia >= maisAntiga && opcoes.dia <= P.hoje() ? opcoes.dia : P.hoje()") && ag.includes("value: diaInicial"), "a venda já começa no dia do caixa aberto");
});
