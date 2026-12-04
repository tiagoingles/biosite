// Produtos da barbearia (fase 19): preço de compra e de venda, estoque fácil, venda pelo barbeiro,
// alerta de estoque baixo e o Financeiro com bruto, custo e lucro.
const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const { calcularFinanceiro } = require("../lib/financeiro-calculo");
const { dinheiro } = require("../lib/produtos");

const { UUIDS } = A;
const POMADA = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const OLEO = "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2";

function rotas(o = {}) {
  return [
    {
      metodo: "GET",
      padrao: /\/rest\/v1\/produtos\?barbearia_id=eq\.[^&]+&select=/,
      resposta: { corpo: [
        { id: POMADA, nome: "Pomada", custo: "18.00", preco: "35.00", estoque: 2, estoque_minimo: 3, foto: "", ativo: true },
        { id: OLEO, nome: "Óleo para barba", custo: null, preco: "40.00", estoque: 10, estoque_minimo: 2, foto: "", ativo: true },
      ] },
    },
    { metodo: "GET", padrao: /\/rest\/v1\/produtos\?barbearia_id=eq\.[^&]+&nome=eq\./, resposta: (url) => ({ corpo: url.includes("Pomada") ? [{ id: POMADA }] : [] }) },
    { metodo: "GET", padrao: /\/rest\/v1\/produtos\?id=eq\./, resposta: (url) => ({ corpo: url.includes(POMADA) && url.includes(UUIDS.barbearia) ? [{ id: POMADA, nome: "Pomada", ativo: o.inativo ? false : true, estoque: 2, estoque_minimo: 3 }] : [] }) },
    { metodo: "POST", padrao: /\/rest\/v1\/produtos$/, resposta: (u, op, corpo) => ({ status: 201, corpo: [{ id: OLEO, ...corpo }] }) },
    { metodo: "PATCH", padrao: /\/rest\/v1\/produtos\?id=eq\./, resposta: { status: 204 } },
    { metodo: "GET", padrao: /\/rest\/v1\/produto_movimentos\?/, resposta: { corpo: [
      { produto_id: POMADA, quantidade: -2, preco_unit: "35.00", custo_unit: "18.00", profissional_id: UUIDS.bruno },
      { produto_id: OLEO, quantidade: -1, preco_unit: "40.00", custo_unit: null, profissional_id: UUIDS.rafael },
    ] } },
    { padrao: /\/rest\/v1\/rpc\/produto_movimentar/, resposta: (u, op, corpo) => ({ corpo: o.rpc ? o.rpc(corpo.p) : { estoque: 5, minimo: 3, cruzou: false } }) },
    { padrao: /\/rest\/v1\/profissionais\?id=eq\./, resposta: (url) => ({ corpo: url.includes(UUIDS.rafael) ? [{ id: UUIDS.rafael }] : [] }) },
    ...A.rotasDeConta(),
  ];
}
const post = (corpo, token = "token-dono") => A.chamar(equipe, { metodo: "POST", query: { area: "produtos" }, token, corpo });

test("valores em reais: vírgula, ponto de milhar e número", () => {
  assert.equal(dinheiro("35,5"), 35.5);
  assert.equal(dinheiro("1.234,56"), 1234.56);
  assert.equal(dinheiro(18), 18);
  assert.equal(dinheiro(""), null);
  assert.ok(Number.isNaN(dinheiro("abc")));
});

test("dono cadastra produto com preço de compra e de venda; o estoque inicial entra como reposição", async () => {
  const chamadas = A.instalarFetch(rotas());
  const r = await post({ acao: "criar", nome: "Óleo para barba", custo: "22,00", preco: "45", estoque: 12, minimo: 3 });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  const novo = chamadas.find((c) => c.metodo === "POST" && /\/rest\/v1\/produtos$/.test(c.url));
  assert.deepEqual([novo.corpo.custo, novo.corpo.preco, novo.corpo.estoque_minimo], [22, 45, 3]);
  const mov = chamadas.find((c) => c.url.includes("produto_movimentar"));
  assert.deepEqual([mov.corpo.p.tipo, mov.corpo.p.quantidade, mov.corpo.p.custo_unit], ["entrada", 12, 22]);
});

test("cadastro: nome repetido, sem preço de venda ou quantidade quebrada é recusado", async () => {
  A.instalarFetch(rotas());
  assert.equal((await post({ acao: "criar", nome: "Pomada", preco: "35" })).statusCode, 409);
  assert.equal((await post({ acao: "criar", nome: "Gel", preco: "" })).statusCode, 400);
  assert.equal((await post({ acao: "criar", nome: "Gel", preco: "20", estoque: "1,5" })).statusCode, 400);
  assert.equal((await post({ acao: "criar", nome: "Gel", preco: "20" }, "token-bruno")).statusCode, 403, "barbeiro não cadastra");
});

test("lista: o dono vê compra e lucro; o barbeiro só preço, estoque e as vendas dele", async () => {
  A.instalarFetch(rotas());
  let r = await A.chamar(equipe, { query: { area: "produtos" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const pomada = r.body.produtos.find((p) => p.nome === "Pomada");
  assert.deepEqual([pomada.custo, pomada.lucro, pomada.baixo], [18, 17, true]);
  assert.deepEqual(r.body.baixos.map((b) => b.nome), ["Pomada"], "2 em estoque, mínimo 3");
  assert.deepEqual(r.body.hoje, { unidades: 3, bruto: 110, custo: 36, lucro: 74 });
  r = await A.chamar(equipe, { query: { area: "produtos" }, token: "token-bruno" });
  assert.equal(r.statusCode, 200);
  assert.ok(r.body.produtos.every((p) => p.custo === undefined && p.lucro === undefined), "barbeiro não vê o preço de compra");
  assert.deepEqual(r.body.hoje, { unidades: 2, bruto: 70 }, "só as vendas do Bruno");
});

test("estoque fácil: +1 repõe com o preço de compra, -1 tira sem venda; só o dono", async () => {
  const chamadas = A.instalarFetch(rotas());
  let r = await post({ acao: "estoque", id: POMADA, quantidade: 1 });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(chamadas.filter((c) => c.url.includes("produto_movimentar")).map((c) => [c.corpo.p.tipo, c.corpo.p.quantidade]), [["entrada", 1]]);
  r = await post({ acao: "estoque", id: POMADA, quantidade: -1 });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(chamadas.filter((c) => c.url.includes("produto_movimentar")).at(-1).corpo.p.tipo, "ajuste");
  assert.equal((await post({ acao: "estoque", id: POMADA, quantidade: 0 })).statusCode, 400);
  assert.equal((await post({ acao: "estoque", id: POMADA, quantidade: 1 }, "token-bruno")).statusCode, 403);
  assert.equal((await post({ acao: "estoque", id: OLEO.replace("b2", "c3"), quantidade: 1 })).statusCode, 404, "produto de outra barbearia");
});

test("venda: o barbeiro vende em nome dele; chegou ao mínimo, a resposta avisa", async () => {
  const chamadas = A.instalarFetch(rotas({ rpc: () => ({ estoque: 1, minimo: 3, cruzou: true }) }));
  let r = await post({ acao: "vender", id: POMADA, quantidade: 1 }, "token-bruno");
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  assert.equal(r.body.baixo, true);
  const mov = chamadas.find((c) => c.url.includes("produto_movimentar"));
  assert.deepEqual([mov.corpo.p.tipo, mov.corpo.p.quantidade, mov.corpo.p.profissional_id], ["venda", 1, UUIDS.bruno]);
  r = await post({ acao: "vender", id: POMADA, quantidade: 2, profissionalId: UUIDS.rafael });
  assert.equal(r.statusCode, 201);
  assert.equal(chamadas.filter((c) => c.url.includes("produto_movimentar")).at(-1).corpo.p.profissional_id, UUIDS.rafael, "o dono diz quem vendeu");
  assert.equal((await post({ acao: "vender", id: POMADA, quantidade: 0 })).statusCode, 400);
});

test("produto desativado não é vendido", async () => {
  A.instalarFetch(rotas({ inativo: true }));
  assert.equal((await post({ acao: "vender", id: POMADA })).statusCode, 409);
});

test("financeiro: venda de produto entra com bruto, custo e lucro (o custo é o do dia da venda)", () => {
  const hoje = "2026-11-17";
  const f = calcularFinanceiro(hoje, {
    pedidos: [{ dia: hoje, status: "realizado", valor: 50, comissao_pct: 40, profissional_id: "p1" }],
    vendasProdutos: [
      { dia: hoje, quantidade: -2, preco_unit: "35.00", custo_unit: "18.00" },
      { dia: "2026-11-10", quantidade: -1, preco_unit: "40.00", custo_unit: null },
    ],
  });
  const d = f.resumo.dia;
  assert.deepEqual([d.produtos, d.custoProdutos, d.lucroProdutos, d.produtosVendidos], [70, 36, 34, 2]);
  assert.equal(d.entradas, 120, "atendimento + produtos");
  assert.equal(d.lucro, 50 - 20 - d.gastosFixos - 0 + 70 - 36, "lucro desconta comissão e o custo dos produtos");
  assert.equal(f.resumo.ultimos30.produtos, 110);
  assert.equal(f.temProdutos, true);
  assert.equal(f.serie.at(-1).produtos, 70);
});

test("telas: Produtos e estoque no Financeiro, Vender produto nos dois painéis e aviso de repor no Hoje do dono", () => {
  const fs = require("fs");
  const path = require("path");
  const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const fin = ler("financeiro.html");
  assert.match(fin, /id="secProdutos"/);
  assert.match(fin, /area=produtos/);
  assert.match(fin, /Custo dos produtos/, "o cartão do período mostra o custo dos produtos");
  assert.match(fin, /Repor estoque/);
  assert.match(ler("painel-agenda.js"), /P\.venderProduto = venderProduto;/);
  for (const p of ["painel-dono.html", "painel-barbeiro.html"]) assert.match(ler(p), /P\.venderProduto\(ctx\)/, p);
  assert.match(ler("painel-dono.html"), /Hora de repor: /);
  assert.match(ler("lib/pedidos-painel.js"), /estoqueBaixo/);
});

// Fase 31 (pedido do Manolo): forma de pagamento na venda e apagar produto que nunca foi vendido
test("venda com forma de pagamento: vai para o movimento; forma desconhecida é recusada", async () => {
  const chamadas = A.instalarFetch(rotas());
  let r = await post({ acao: "vender", id: POMADA, quantidade: 1, forma_pagamento: "pix" }, "token-bruno");
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  const mov = chamadas.find((c) => c.url.includes("produto_movimentar"));
  assert.equal(mov.corpo.p.forma_pagamento, "pix");
  r = await post({ acao: "vender", id: POMADA, quantidade: 1, forma_pagamento: "cheque" });
  assert.equal(r.statusCode, 400);
});

test("apagar: só o dono e só produto que nunca foi vendido; vendido pede para desativar", async () => {
  let vendas = [{ id: "m1" }];
  const chamadas = A.instalarFetch([
    { metodo: "GET", padrao: /produto_movimentos[?]produto_id=eq[.]/, resposta: () => ({ corpo: vendas }) },
    { metodo: "DELETE", padrao: /rest[/]v1[/]produtos[?]id=eq[.]/, resposta: { status: 204 } },
    ...rotas(),
  ]);
  let r = await post({ acao: "apagar", id: POMADA });
  assert.equal(r.statusCode, 409, "já vendido: fica no histórico do Financeiro");
  assert.match(r.body.message, /Desativar/);
  assert.ok(!chamadas.some((c) => c.metodo === "DELETE"), "não apaga produto vendido");
  vendas = [];
  r = await post({ acao: "apagar", id: POMADA });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const del = chamadas.find((c) => c.metodo === "DELETE");
  assert.ok(del.url.includes(`produtos?id=eq.${POMADA}&barbearia_id=eq.${UUIDS.barbearia}`), "só o desta barbearia");
  assert.equal((await post({ acao: "apagar", id: POMADA }, "token-bruno")).statusCode, 403, "barbeiro não apaga");
  assert.equal((await post({ acao: "apagar", id: OLEO })).statusCode, 404, "produto que não é desta barbearia");
});

test("financeiro por forma de pagamento: atendimentos e produtos somados por forma; sem forma vai para 'sem'", () => {
  const hoje = "2026-11-14";
  const r = calcularFinanceiro(hoje, {
    pedidos: [
      { id: "a", dia: hoje, status: "realizado", valor: 40, forma_pagamento: "pix", comissao_pct: 0, servico: "Corte" },
      { id: "b", dia: hoje, status: "realizado", valor: 30, forma_pagamento: "dinheiro", comissao_pct: 0, servico: "Corte" },
      { id: "c", dia: hoje, status: "realizado", valor: 25, forma_pagamento: null, comissao_pct: 0, servico: "Corte" },
      { id: "d", dia: hoje, status: "nao_realizado", valor: 99, forma_pagamento: "credito", servico: "Corte" },
    ],
    vendasProdutos: [{ id: "v", quantidade: -2, preco_unit: "35.00", custo_unit: "18.00", forma_pagamento: "debito", dia: hoje }],
  });
  assert.deepEqual(r.resumo.dia.porForma, { dinheiro: 30, pix: 40, debito: 70, credito: 0, parcelado: 0, presente: 0, sem: 25 }, "não realizado não entra");
});

// Fase 43 (pedido do Tiago, 02/12): produto de preço variável, a peça da prótese. O custo e o preço mudam a cada compra e a
// cada venda: na venda a pessoa diz "pegou por X e vendeu por Y", sem estoque, e o Financeiro calcula o lucro de cada venda.
const PROTESE = "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4";
function rotasProtese(o = {}) {
  const catalogo = {
    [POMADA]: { id: POMADA, nome: "Pomada", ativo: true, estoque: 2, estoque_minimo: 3, preco_variavel: false },
    [PROTESE]: { id: PROTESE, nome: "Prótese capilar", ativo: !o.inativo, estoque: 0, estoque_minimo: 0, preco_variavel: true },
  };
  return [
    { metodo: "GET", padrao: /\/rest\/v1\/produtos\?id=eq\./, resposta: (url) => { const id = Object.keys(catalogo).find((i) => url.includes(i)); return { corpo: id && url.includes(UUIDS.barbearia) ? [catalogo[id]] : [] }; } },
    ...rotas(o),
  ];
}
const gravados = (chamadas) => chamadas.filter((c) => c.url.includes("produto_movimentar")).map((c) => c.corpo.p);

test("preço variável: o cadastro não pede preço nem estoque (o que for informado de estoque é ignorado)", async () => {
  const chamadas = A.instalarFetch(rotasProtese());
  const r = await post({ acao: "criar", nome: "Prótese capilar", preco_variavel: true, estoque: 5, minimo: 2 });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  assert.equal(r.body.produto.variavel, true);
  const novo = chamadas.find((c) => c.metodo === "POST" && /\/rest\/v1\/produtos$/.test(c.url));
  assert.deepEqual([novo.corpo.preco_variavel, novo.corpo.preco, novo.corpo.custo, novo.corpo.estoque_minimo], [true, 0, null, 0]);
  assert.equal(gravados(chamadas).length, 0, "não usa estoque: nada de reposição inicial");
  assert.equal((await post({ acao: "criar", nome: "Outra peça", preco_variavel: true, preco: "abc" })).statusCode, 400, "preço de referência quebrado");
  assert.equal((await post({ acao: "criar", nome: "Gel", preco: "" })).statusCode, 400, "produto normal continua exigindo o preço de venda");
  const normal = A.instalarFetch(rotasProtese());
  assert.equal((await post({ acao: "criar", nome: "Óleo para barba", preco: "45" })).statusCode, 201);
  assert.ok(!("preco_variavel" in normal.find((c) => c.metodo === "POST" && /\/rest\/v1\/produtos$/.test(c.url)).corpo), "produto normal não manda a coluna nova");
});

test("preço variável: a venda grava o que pegou (custo) e o que vendeu, sem baixar estoque nem avisar de estoque baixo", async () => {
  const chamadas = A.instalarFetch(rotasProtese({ rpc: () => ({ estoque: 0, minimo: 0, cruzou: false }) }));
  let r = await post({ acao: "vender", id: PROTESE, custo: "1.450,50", preco: "3200", forma_pagamento: "pix" });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  let mov = gravados(chamadas).at(-1);
  assert.deepEqual([mov.tipo, mov.quantidade, mov.custo_unit, mov.preco_unit, mov.forma_pagamento], ["venda", 1, 1450.5, 3200, "pix"]);
  assert.deepEqual([r.body.baixo, r.body.semEstoque, r.body.lucro], [false, false, 1749.5], "estoque 0 e mínimo 0 não é 'estoque baixo'");
  // Número no lugar de texto, e quem vende é o barbeiro: grava em nome dele e a resposta não mostra o lucro
  r = await post({ acao: "vender", id: PROTESE, custo: 1500, preco: 3000, forma_pagamento: "dinheiro" }, "token-bruno");
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  mov = gravados(chamadas).at(-1);
  assert.deepEqual([mov.custo_unit, mov.preco_unit, mov.profissional_id], [1500, 3000, UUIDS.bruno]);
  assert.equal(r.body.lucro, undefined, "o barbeiro não vê o lucro");
  // Abaixo do custo pode: o lucro sai negativo
  r = await post({ acao: "vender", id: PROTESE, custo: "3500", preco: "3000", forma_pagamento: "credito" });
  assert.equal(r.statusCode, 201);
  assert.equal(r.body.lucro, -500);
  // Zero e o limite de 100.000 valem
  assert.equal((await post({ acao: "vender", id: PROTESE, custo: "0", preco: "100000", forma_pagamento: "pix" })).statusCode, 201);
  // Desativado não vende
  A.instalarFetch(rotasProtese({ inativo: true }));
  assert.equal((await post({ acao: "vender", id: PROTESE, custo: "1", preco: "2", forma_pagamento: "pix" })).statusCode, 409);
});

test("preço variável: sem o 'pegou por' ou o 'vendeu por' (ou com valor inválido) a venda é recusada e nada é gravado", async () => {
  const chamadas = A.instalarFetch(rotasProtese());
  const base = { acao: "vender", id: PROTESE, forma_pagamento: "pix" };
  const ruins = [{}, { custo: "1500" }, { preco: "3000" }, { custo: "", preco: "3000" }, { custo: "1500", preco: "abc" }, { custo: "-5", preco: "3000" }, { custo: "1500", preco: "100001" }, { custo: 1500, preco: -1 }, { custo: null, preco: null }];
  for (const corpo of ruins) {
    const r = await post({ ...base, ...corpo });
    assert.equal(r.statusCode, 400, JSON.stringify(corpo) + " -> " + JSON.stringify(r.body));
  }
  assert.match((await post({ ...base, preco: "3000" })).body.message, /pegou/, "diz o que falta");
  assert.match((await post({ ...base, custo: "1500" })).body.message, /vendeu/);
  assert.equal(gravados(chamadas).length, 0, "nenhuma venda gravada");
});

test("preço variável: não usa estoque (+ e − são recusados) e nunca aparece em 'hora de repor'", async () => {
  const chamadas = A.instalarFetch([
    { metodo: "GET", padrao: /\/rest\/v1\/produtos\?barbearia_id=eq\.[^&]+&select=/, resposta: { corpo: [
      { id: PROTESE, nome: "Prótese capilar", custo: null, preco: "0.00", estoque: 0, estoque_minimo: 0, foto: "", ativo: true, preco_variavel: true },
      { id: POMADA, nome: "Pomada", custo: "18.00", preco: "35.00", estoque: 2, estoque_minimo: 3, foto: "", ativo: true, preco_variavel: false },
    ] } },
    ...rotasProtese(),
  ]);
  let r = await A.chamar(equipe, { query: { area: "produtos" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const protese = r.body.produtos.find((p) => p.id === PROTESE);
  assert.deepEqual([protese.variavel, protese.baixo, protese.lucro], [true, false, null]);
  assert.equal(r.body.produtos.find((p) => p.id === POMADA).variavel, false);
  assert.deepEqual(r.body.baixos.map((b) => b.nome), ["Pomada"], "estoque 0 com mínimo 0 não é 'acabou' para preço variável");
  r = await post({ acao: "estoque", id: PROTESE, quantidade: 1 });
  assert.equal(r.statusCode, 409);
  assert.match(r.body.message, /não usa estoque/);
  assert.equal(gravados(chamadas).length, 0);
  assert.match(require("fs").readFileSync(require("path").join(__dirname, "..", "lib", "pedidos-painel.js"), "utf8"), /!p\.preco_variavel/, "o aviso do painel do dono também ignora o preço variável");
});

test("produto normal continua igual: a venda usa o preço e o custo do cadastro, mesmo que cheguem valores no pedido", async () => {
  const chamadas = A.instalarFetch(rotasProtese({ rpc: () => ({ estoque: 1, minimo: 3, cruzou: true }) }));
  const r = await post({ acao: "vender", id: POMADA, quantidade: 1, custo: "1", preco: "1", forma_pagamento: "pix" });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  const mov = gravados(chamadas)[0];
  assert.deepEqual([mov.custo_unit, mov.preco_unit, mov.quantidade, "lucro" in r.body, r.body.baixo], [undefined, undefined, 1, false, true]);
  assert.equal((await post({ acao: "vender", id: POMADA, quantidade: 1, forma_pagamento: "pix" })).statusCode, 201, "sem valores no pedido, como sempre");
});

test("financeiro: venda de preço variável entra com o custo e o preço de cada venda; o prejuízo aparece negativo", () => {
  const hoje = "2026-12-02";
  const vendasProdutos = [
    { id: "v1", produto_id: "pr4", dia: hoje, criado_em: hoje + "T15:00:00Z", quantidade: -1, preco_unit: "3200.00", custo_unit: "1450.00", forma_pagamento: "pix" },
    { id: "v2", produto_id: "pr4", dia: "2026-12-01", criado_em: "2026-12-01T14:00:00Z", quantidade: -1, preco_unit: "2800.00", custo_unit: "3000.00", forma_pagamento: "credito" },
    { id: "v3", produto_id: "pr1", dia: hoje, criado_em: hoje + "T12:00:00Z", quantidade: -2, preco_unit: "35.00", custo_unit: "18.00", forma_pagamento: "dinheiro" },
    { id: "v4", produto_id: "pr4", dia: "2026-10-23", criado_em: "2026-10-23T13:00:00Z", quantidade: -1, preco_unit: "3500.00", custo_unit: "1800.00", forma_pagamento: null },
  ];
  const f = calcularFinanceiro(hoje, { vendasProdutos, produtosVariaveis: [{ id: "pr4", nome: "Prótese capilar" }] });
  const d = f.resumo.dia;
  assert.deepEqual([d.produtos, d.custoProdutos, d.lucroProdutos, d.lucro], [3270, 1486, 1784, 1784], "a peça (3.200 − 1.450) e a pomada (70 − 36)");
  const mes = f.resumo.mes;
  assert.deepEqual([mes.produtos, mes.custoProdutos, mes.lucroProdutos], [6070, 4486, 1584], "a venda abaixo do custo (2.800 − 3.000) desconta");
  assert.deepEqual(d.porForma, { dinheiro: 70, pix: 3200, debito: 0, credito: 0, parcelado: 0, presente: 0, sem: 0 }, "a Caixa e as formas contam o valor vendido");
  assert.equal(f.temVariaveis, true);
  // Cada venda de preço variável, a mais recente primeiro; a pomada (preço fixo) não entra nessa lista
  assert.deepEqual(f.variaveis.vendas.map((v) => [v.dia, v.produto, v.pegouPor, v.vendeuPor, v.lucro, v.forma]), [
    [hoje, "Prótese capilar", 1450, 3200, 1750, "pix"],
    ["2026-12-01", "Prótese capilar", 3000, 2800, -200, "credito"],
    ["2026-10-23", "Prótese capilar", 1800, 3500, 1700, null],
  ]);
  // Total do mês por produto: a venda de outubro fica de fora
  assert.deepEqual(f.variaveis.mes.produtos, [{ produtoId: "pr4", produto: "Prótese capilar", vendas: 2, unidades: 2, vendido: 6000, custo: 4450, lucro: 1550 }]);
  assert.equal(calcularFinanceiro(hoje, { vendasProdutos }).temVariaveis, false, "sem a lista de produtos variáveis, tudo é produto normal");
});

test("o financeiro lê os produtos de preço variável da própria barbearia e mostra cada venda", async () => {
  const hoje = A.hoje();
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { padrao: /\/rest\/v1\/produtos\?barbearia_id=eq\./, resposta: { corpo: [{ id: PROTESE, nome: "Prótese capilar" }] } },
    { padrao: /\/rest\/v1\/produto_movimentos\?barbearia_id=eq\./, resposta: { corpo: [{ id: "m1", produto_id: PROTESE, quantidade: -1, preco_unit: "3000.00", custo_unit: "1500.00", forma_pagamento: "pix", dia: hoje, criado_em: hoje + "T12:00:00Z" }] } },
    { padrao: /\/rest\/v1\/(pedidos|despesas|insumos|insumo_movimentos|servicos_precos|profissionais|clube_pagamentos|caixa_movimentos|caixas)\?barbearia_id=eq\./, resposta: { corpo: [] } },
  ]);
  const r = await A.chamar(equipe, { query: { area: "financeiro" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.resumo.dia.lucroProdutos, r.body.temVariaveis], [1500, true]);
  assert.deepEqual(r.body.variaveis.vendas.map((v) => [v.produto, v.pegouPor, v.vendeuPor, v.lucro]), [["Prótese capilar", 1500, 3000, 1500]]);
  const consulta = chamadas.find((c) => /\/rest\/v1\/produtos\?/.test(c.url)).url;
  assert.ok(consulta.includes(`barbearia_id=eq.${UUIDS.barbearia}`) && consulta.includes("or=(preco_variavel.eq.true,nome.ilike."), consulta);
});

test("telas: cadastro com a opção de preço variável, 'Pegou por' e 'Vendeu por' na venda, e a lista de vendas no Financeiro", () => {
  const fs = require("fs");
  const path = require("path");
  const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const fin = ler("financeiro.html");
  assert.match(fin, /id="prodVariavel"/);
  assert.ok(fin.includes("Custo e preço mudam a cada venda (informar na hora de vender)"));
  for (const arquivo of ["financeiro.html", "painel-agenda.js"]) for (const t of ["Pegou por (custo) R$", "Vendeu por R$"]) assert.ok(ler(arquivo).includes(t), arquivo + ": " + t);
  assert.ok(fin.includes("Vendas de preço variável") && fin.includes("Prejuízo de"), "cada venda mostra o lucro ou o prejuízo");
  assert.match(ler("supabase/fase43-produto-preco-variavel.sql"), /add column if not exists preco_variavel boolean not null default false/);
});

test("prévia: tem um produto de preço variável e o Financeiro da prévia mostra as vendas dele", () => {
  const D = require("../scripts/previa-dados");
  assert.ok(D.produtosPrev.some((p) => p.variavel && p.nome === "Prótese capilar"));
  const f = D.financeiroPrevia();
  assert.equal(f.temVariaveis, true);
  assert.ok(f.variaveis.vendas.some((v) => v.lucro < 0) && f.variaveis.vendas.some((v) => v.lucro > 0), "uma venda com lucro e uma com prejuízo");
});
