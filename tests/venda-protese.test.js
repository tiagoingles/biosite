// Fase 45 (pedido do Tiago, 02/12): a prótese (produto de preço variável) ganha a venda na aba Prótese, com as vendas do mês, o custo
// e o lucro, e deixa de se misturar com os demais produtos nos números (hoje, Financeiro). O dinheiro continua somando como antes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const { calcularFinanceiro } = require("../lib/financeiro-calculo");
const { hojeBr } = require("../lib/horarios");

const { UUIDS } = A;
const POMADA = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const PROTESE = "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4";
const CLIENTE = "e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5";
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const HOJE = hojeBr();
const MES = HOJE.slice(0, 7);
// "AAAA-MM" andando n meses
const outroMes = (m, n) => {
  const t = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + n;
  return Math.floor(t / 12) + "-" + String((t % 12) + 1).padStart(2, "0");
};
const MES_PASSADO = outroMes(MES, -1);

// Vendas da peça no banco: uma hoje, para a Marcos (lucro), uma no 1º dia do mês, abaixo do custo (prejuízo), e uma do mês passado
const MOVIMENTOS = [
  { id: "m1", produto_id: PROTESE, quantidade: -1, preco_unit: "3200.00", custo_unit: "1450.00", forma_pagamento: "pix", dia: HOJE, criado_em: HOJE + "T15:00:00Z", cliente_id: CLIENTE },
  { id: "m2", produto_id: PROTESE, quantidade: -1, preco_unit: "2800.00", custo_unit: "3000.00", forma_pagamento: "credito", dia: MES + "-01", criado_em: MES + "-01T12:00:00Z", cliente_id: null },
  { id: "m3", produto_id: PROTESE, quantidade: -1, preco_unit: "3500.00", custo_unit: "1800.00", forma_pagamento: "dinheiro", dia: MES_PASSADO + "-15", criado_em: MES_PASSADO + "-15T13:00:00Z", cliente_id: null },
];
// Devolve só as linhas do intervalo de dias que a consulta pediu (como o banco faz)
function doIntervalo(url) {
  const de = (url.match(/dia=gte\.(\d{4}-\d{2}-\d{2})/) || [])[1] || "0000-00-00";
  const ate = (url.match(/dia=lte\.(\d{4}-\d{2}-\d{2})/) || [])[1] || "9999-99-99";
  return MOVIMENTOS.filter((m) => m.dia >= de && m.dia <= ate);
}

function rotas(o = {}) {
  return [
    // Prótese = preço variável ou nome que começa com "Prótese" (04/12: a Dom Manolo cadastra cada modelo como produto de estoque)
    { metodo: "GET", padrao: /\/rest\/v1\/produtos\?barbearia_id=eq\.[^&]+&or=\(preco_variavel\.eq\.true,nome\.ilike\.Pr(%C3%B3|ó)tese\*,nome\.ilike\.Protese\*\)/, resposta: { corpo: o.semVariaveis ? [] : [{ id: PROTESE, nome: "Prótese capilar", ativo: true }] } },
    { metodo: "GET", padrao: /\/rest\/v1\/produto_movimentos\?barbearia_id=eq\.[^&]+&tipo=eq\.venda&produto_id=in\./, resposta: (url) => ({ corpo: doIntervalo(url) }) },
    { metodo: "GET", padrao: /\/rest\/v1\/clientes\?barbearia_id=eq\.[^&]+&id=in\./, resposta: o.carteiraFalha ? { status: 500, corpo: { message: "falhou" } } : { corpo: [{ id: CLIENTE, nome: "Marcos Lima" }] } },
    // Lista de produtos e as vendas de hoje (a pomada e a peça), para o "hoje" do Vender produto
    { metodo: "GET", padrao: /\/rest\/v1\/produtos\?barbearia_id=eq\.[^&]+&select=/, resposta: { corpo: [
      { id: POMADA, nome: "Pomada", custo: "18.00", preco: "35.00", estoque: 5, estoque_minimo: 1, foto: "", ativo: true, preco_variavel: false },
      { id: PROTESE, nome: "Prótese capilar", custo: null, preco: "0.00", estoque: 0, estoque_minimo: 0, foto: "", ativo: true, preco_variavel: true },
    ] } },
    { metodo: "GET", padrao: /\/rest\/v1\/produto_movimentos\?barbearia_id=eq\.[^&]+&tipo=eq\.venda&dia=eq\./, resposta: { corpo: [
      { produto_id: POMADA, quantidade: -2, preco_unit: "35.00", custo_unit: "18.00", profissional_id: UUIDS.rafael },
      { produto_id: PROTESE, quantidade: -1, preco_unit: "3200.00", custo_unit: "1450.00", profissional_id: UUIDS.bruno },
      { produto_id: POMADA, quantidade: -1, preco_unit: "35.00", custo_unit: "18.00", profissional_id: UUIDS.bruno },
    ] } },
    ...A.rotasDeConta(),
  ];
}
const get = (query, token = "token-dono") => A.chamar(equipe, { query: { area: "produtos", ...query }, token });
const consultas = (chamadas, trecho) => chamadas.filter((c) => c.url.includes(trecho));

test("aba Prótese: o dono vê as vendas do mês com cliente, custo, preço e lucro, e os totais do mês", async () => {
  const chamadas = A.instalarFetch(rotas());
  const r = await get({ variaveis: "1" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.temVariaveis, r.body.mes, r.body.atual, r.body.de, r.body.ate], [true, MES, MES, MES + "-01", HOJE]);
  assert.deepEqual(r.body.produtos, [{ id: PROTESE, nome: "Prótese capilar", ativo: true }]);
  // Mais recente primeiro; só as vendas do mês (a do mês passado fica de fora)
  assert.equal(r.body.vendas.length, 2);
  const [primeira, segunda] = r.body.vendas;
  assert.deepEqual([primeira.dia, primeira.cliente, primeira.pegouPor, primeira.vendeuPor, primeira.lucro, primeira.forma], [HOJE, "Marcos Lima", 1450, 3200, 1750, "pix"]);
  assert.deepEqual([segunda.dia, segunda.cliente, segunda.pegouPor, segunda.vendeuPor, segunda.lucro], [MES + "-01", "", 3000, 2800, -200], "a venda abaixo do custo é prejuízo e sem cliente fica sem nome");
  assert.deepEqual(r.body.totais, { vendas: 2, unidades: 2, vendido: 6000, custo: 4450, lucro: 1550 });
  // A leitura é só da barbearia do dono, só vendas, só dos produtos de preço variável e só do mês
  const mov = consultas(chamadas, "produto_movimentos")[0].url;
  assert.ok(mov.includes(`barbearia_id=eq.${UUIDS.barbearia}`) && mov.includes("tipo=eq.venda") && mov.includes(`produto_id=in.(${PROTESE})`), mov);
  assert.ok(mov.includes(`dia=gte.${MES}-01`) && mov.includes(`dia=lte.${HOJE}`), mov);
  const carteira = consultas(chamadas, "/clientes?")[0].url;
  assert.ok(carteira.includes(`barbearia_id=eq.${UUIDS.barbearia}`) && carteira.includes(`id=in.(${CLIENTE})`), "só os clientes que compraram, da carteira desta barbearia: " + carteira);
});

test("aba Prótese: outro mês pelo parâmetro mes; mês que não chegou ou inválido vale o de hoje", async () => {
  const chamadas = A.instalarFetch(rotas());
  const passado = await get({ variaveis: "1", mes: MES_PASSADO });
  assert.equal(passado.statusCode, 200);
  const dias = new Date(Date.UTC(Number(MES_PASSADO.slice(0, 4)), Number(MES_PASSADO.slice(5, 7)), 0)).getUTCDate();
  assert.deepEqual([passado.body.mes, passado.body.de, passado.body.ate], [MES_PASSADO, MES_PASSADO + "-01", MES_PASSADO + "-" + String(dias).padStart(2, "0")], "o mês passado vai até o último dia");
  assert.deepEqual(passado.body.vendas.map((v) => v.vendeuPor), [3500]);
  assert.deepEqual(passado.body.totais, { vendas: 1, unidades: 1, vendido: 3500, custo: 1800, lucro: 1700 });
  assert.ok(!consultas(chamadas, "/clientes?").length, "sem venda ligada a cliente, não lê a carteira");
  for (const estranho of [outroMes(MES, 1), "2026-13", "abc", "2026-1", ""]) {
    const r = await get({ variaveis: "1", mes: estranho });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.mes, MES, "mes=" + estranho + " cai no mês de hoje");
  }
});

test("aba Prótese: sem produto de preço variável não há nada para mostrar, e a falha na carteira só tira o nome", async () => {
  let chamadas = A.instalarFetch(rotas({ semVariaveis: true }));
  let r = await get({ variaveis: "1" });
  assert.equal(r.statusCode, 200);
  assert.deepEqual([r.body.temVariaveis, r.body.vendas, r.body.produtos], [false, [], []]);
  assert.deepEqual(r.body.totais, { vendas: 0, unidades: 0, vendido: 0, custo: 0, lucro: 0 });
  assert.equal(consultas(chamadas, "produto_movimentos").length, 0, "nem lê as vendas");
  chamadas = A.instalarFetch(rotas({ carteiraFalha: true }));
  r = await get({ variaveis: "1" });
  assert.equal(r.statusCode, 200, "a carteira falhou, a lista segue");
  assert.deepEqual(r.body.vendas.map((v) => [v.vendeuPor, v.cliente]), [[3200, ""], [2800, ""]]);
  assert.equal(r.body.totais.vendido, 6000, "os valores não mudam");
});

test("aba Prótese: só o dono vê (tem custo e lucro); o barbeiro continua com a lista de produtos de sempre", async () => {
  const chamadas = A.instalarFetch(rotas());
  const r = await get({ variaveis: "1" }, "token-bruno");
  assert.equal(r.statusCode, 403);
  assert.match(r.body.message, /dono/);
  assert.equal(consultas(chamadas, "produto_movimentos").length, 0, "nada foi lido");
  const lista = await get({}, "token-bruno");
  assert.equal(lista.statusCode, 200);
  assert.ok(lista.body.produtos.every((p) => p.custo === undefined && p.lucro === undefined), "o barbeiro não vê custo nem lucro");
  assert.equal(lista.body.hojeProtese, undefined);
  assert.equal((await get({ variaveis: "1" }, "")).statusCode, 401, "sem login não vê");
});

test("Vender produto: hoje do dono não soma a prótese (vem em hojeProtese); o barbeiro vê tudo o que ele vendeu", async () => {
  A.instalarFetch(rotas());
  const dono = await get({});
  assert.equal(dono.statusCode, 200, JSON.stringify(dono.body));
  assert.deepEqual(dono.body.hoje, { unidades: 3, bruto: 105, custo: 54, lucro: 51 }, "só a pomada (2 + 1)");
  assert.deepEqual(dono.body.hojeProtese, { vendas: 1, unidades: 1, vendido: 3200, custo: 1450, lucro: 1750 });
  assert.equal(dono.body.produtos.find((p) => p.id === PROTESE).variavel, true);
  const bruno = await get({}, "token-bruno");
  assert.deepEqual(bruno.body.hoje, { unidades: 2, bruto: 3235 }, "as duas vendas do Bruno (a peça e uma pomada), como antes");
  assert.equal(bruno.body.hojeProtese, undefined, "o barbeiro não vê o lucro da prótese");
});

test("Financeiro: a prótese vem separada dos demais produtos e o total (entradas, lucro) não muda", () => {
  // valores = [quantidade, preço de venda, custo]
  const venda = (id, produto, valores) => ({ id, produto_id: produto, dia: HOJE, criado_em: HOJE + "T12:00:00Z", quantidade: -valores[0], preco_unit: valores[1], custo_unit: valores[2], forma_pagamento: "pix" });
  const vendasProdutos = [venda("v1", PROTESE, [1, 3200, 1450]), venda("v2", POMADA, [2, 35, 18])];
  const com = calcularFinanceiro(HOJE, { vendasProdutos, produtosVariaveis: [{ id: PROTESE, nome: "Prótese capilar" }] });
  const sem = calcularFinanceiro(HOJE, { vendasProdutos });
  const d = com.resumo.dia;
  assert.deepEqual(d.comuns, { vendas: 1, unidades: 2, vendido: 70, custo: 36, lucro: 34 });
  assert.deepEqual(d.protese, { vendas: 1, unidades: 1, vendido: 3200, custo: 1450, lucro: 1750 });
  // Os campos de sempre continuam somando tudo, e as duas partes fecham com eles
  assert.deepEqual([d.produtos, d.custoProdutos, d.lucroProdutos, d.produtosVendidos], [3270, 1486, 1784, 3]);
  assert.equal(d.comuns.vendido + d.protese.vendido, d.produtos);
  assert.equal(d.comuns.custo + d.protese.custo, d.custoProdutos);
  assert.equal(d.comuns.lucro + d.protese.lucro, d.lucroProdutos);
  assert.deepEqual([d.entradas, d.lucro, d.porForma], [sem.resumo.dia.entradas, sem.resumo.dia.lucro, sem.resumo.dia.porForma], "o dinheiro entra igual (e o Caixa também)");
  // Sem a lista de produtos de preço variável, tudo é produto comum, como antes
  assert.deepEqual(sem.resumo.dia.protese, { vendas: 0, unidades: 0, vendido: 0, custo: 0, lucro: 0 });
  assert.equal(sem.resumo.dia.comuns.vendido, 3270);
  assert.deepEqual([com.temProdutosComuns, com.temVariaveis, com.temProdutos], [true, true, true]);
  // Só vendeu a prótese: há produtos vendidos, mas nenhum "comum"
  const so = calcularFinanceiro(HOJE, { vendasProdutos: [venda("v1", PROTESE, [1, 3200, 1450])], produtosVariaveis: [{ id: PROTESE, nome: "Prótese capilar" }] });
  assert.deepEqual([so.temProdutosComuns, so.temVariaveis, so.temProdutos], [false, true, true]);
});

test("telas: a aba Prótese tem as vendas, o botão Vender prótese e a escolha do mês; o Financeiro e a prévia separam a prótese", () => {
  const aba = ler("painel-protese.js");
  for (const t of ["Vendas de prótese", "Vender prótese", "area=produtos&variaveis=1", "soVariaveis: true", "temVariaveis", "Mês anterior", "Próximo mês", "Sem cliente", "Prejuízo"]) assert.ok(aba.includes(t), "painel-protese.js: " + t);
  const agenda = ler("painel-agenda.js");
  assert.ok(agenda.includes("opcoes.soVariaveis") && agenda.includes("opcoes.aoVender") && agenda.includes("p.ativo && (!opcoes.soVariaveis || p.variavel)"), "a janela de venda serve à aba Prótese");
  const fin = ler("financeiro.html");
  assert.ok(fin.includes("Prótese vendida") && fin.includes("Custo da prótese") && fin.includes("temProdutosComuns"), "o Financeiro mostra a prótese à parte");
  const dono = ler("painel-dono.html");
  // Procura a linha do <script>: o nome do arquivo também aparece num comentário mais acima.
  const scriptAgenda = dono.indexOf('<script src="/painel-agenda.js"');
  const scriptProtese = dono.indexOf('<script src="/painel-protese.js"');
  assert.ok(scriptAgenda > -1 && scriptProtese > -1 && scriptAgenda < scriptProtese, "a venda (painel-agenda.js) carrega antes da aba Prótese");
  const css = ler("painel.css");
  assert.ok(css.includes(".pv-venda") && css.includes(".kpis.tres"), "estilos do cartão de vendas");
  const previa = ler("scripts/previa-equipe.js");
  assert.ok(previa.includes("q.variaveis") && previa.includes("hojeProtese"), "a prévia responde às vendas da prótese");
});
