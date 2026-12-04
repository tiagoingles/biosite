// Fase 51 (pedido da Dom Manolo, 04/12): "Cartão presente" como forma de pagamento do atendimento. O Manolo às vezes dá o corte
// de presente; zerando o valor, o barbeiro perdia a comissão. Agora o atendimento guarda o preço do serviço, o barbeiro recebe a
// comissão normal, e nada disso entra como dinheiro: fora da gaveta, da taxa da maquininha, do faturamento, das receitas do
// resultado do dia e do gasto e do ticket do cliente. A venda de produto continua sem essa forma.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const pedido = require("../api/pedido");
const { calcularCaixa } = require("../lib/caixa");
const F = require("../lib/financeiro-calculo");
const { hojeBr, somaDias } = require("../lib/horarios");

const { UUIDS } = A;
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const DIA = "2026-12-04";
// O dia de teste: um corte pago em dinheiro e um corte dado de presente, os dois do Bruno (40%), e um do Rafael no Pix (50%)
const PEDIDOS = [
  { id: "p1", dia: DIA, status: "realizado", valor: "50", comissao_pct: 40, forma_pagamento: "dinheiro", profissional_id: "b1" },
  { id: "p2", dia: DIA, status: "realizado", valor: "45", comissao_pct: 40, forma_pagamento: "presente", profissional_id: "b1" },
  { id: "p3", dia: DIA, status: "realizado", valor: "30", comissao_pct: 50, forma_pagamento: "pix", profissional_id: "b2" },
];
const EQUIPE = [{ id: "b1", nome: "Bruno", comissao_pct: 40, ativo: true }, { id: "b2", nome: "Rafael", comissao_pct: 50, ativo: true }];
const TAXAS = { debito: 2, credito: 5, parcelado: 9 };

test("a forma nova só vale para o atendimento: a lista da venda de produto não muda", () => {
  assert.deepEqual(F.FORMAS_PAGAMENTO, ["dinheiro", "pix", "debito", "credito", "parcelado"]);
  assert.deepEqual(F.FORMAS_ATENDIMENTO, ["dinheiro", "pix", "debito", "credito", "parcelado", "presente"]);
  assert.equal(F.pagou({ forma_pagamento: "presente" }), false);
  assert.equal(F.pagou({ forma_pagamento: null }), true, "atendimento sem forma (antigo ou do clube) continua como pago");
});

test("Financeiro: o presente fica fora do faturamento, das entradas e da taxa; a comissão do barbeiro conta como custo", () => {
  const j = F.calcularFinanceiro(DIA, { pedidos: PEDIDOS, profissionais: EQUIPE, taxas: TAXAS });
  const d = j.resumo.dia;
  assert.deepEqual([d.faturamento, d.entradas, d.atendimentos], [80, 80, 3], "50 em dinheiro + 30 no Pix; o presente conta como atendimento");
  assert.deepEqual([d.presente, d.atendimentosPresente], [45, 1]);
  assert.equal(d.comissoes, 53, "20 + 18 do presente + 15");
  assert.equal(d.taxasCartao, 0, "presente não paga maquininha");
  assert.equal(d.porForma.presente, 45, "aparece como informação");
  assert.deepEqual([d.porForma.dinheiro, d.porForma.pix], [50, 30]);
  assert.equal(d.lucro, 27, "80 − 53 de comissões");
  const hoje = j.serie.find((s) => s.dia === DIA);
  assert.deepEqual([hoje.faturamento, hoje.atendimentos], [80, 3], "o gráfico do dia a dia também não soma o presente");
  // Comissão do mês na tela do Financeiro
  const bruno = j.comissoes.find((p) => p.id === "b1");
  assert.deepEqual([bruno.atendimentos, bruno.faturamento, bruno.comissao], [2, 50, 38]);
});

test("comissão do período (Financeiro e cartão do caixa): o barbeiro ganha a comissão do presente; o valor vai à parte", () => {
  const r = F.comissoesDoPeriodo(DIA, DIA, { pedidos: PEDIDOS, profissionais: EQUIPE });
  const [bruno, rafael] = r.profissionais;
  assert.deepEqual([bruno.atendimentos, bruno.faturamento, bruno.presente, bruno.comissao, bruno.falta], [2, 50, 45, 38, 38]);
  assert.deepEqual(bruno.dias, [{ dia: DIA, atendimentos: 2, faturamento: 50, comissao: 38, pago: 0 }]);
  assert.deepEqual([rafael.presente, rafael.comissao], [0, 15]);
  assert.equal(r.total.comissao, 53);
});

test("caixa: o presente não entra na gaveta nem no que entrou no dia; fica em entradas.presente", () => {
  const r = calcularCaixa({ troco: "50.00" }, [], PEDIDOS, [{ quantidade: -1, preco_unit: "35.00", forma_pagamento: "debito" }]);
  assert.deepEqual(r.entradas, { dinheiro: 50, pix: 30, debito: 35, credito: 0, parcelado: 0, presente: 45, sem: 0 });
  assert.equal(r.total, 115, "50 + 30 + 35: o presente não é dinheiro que entrou");
  assert.equal(r.esperado, 100, "50 de troco + 50 em dinheiro");
  assert.equal(F.taxaDaMaquininha({ presente: 1000 }, TAXAS), 0);
});

test("resultado do dia (aba Caixa): o presente não é receita; a comissão entra nos custos; vem como informação", () => {
  const [dia] = F.resultadosPorDia(DIA, DIA, { pedidos: PEDIDOS, taxas: TAXAS });
  const por = (l) => Object.fromEntries(l.map((x) => [x.chave, x.valor]));
  assert.equal(por(dia.receitas).servicos, 80);
  assert.equal(dia.receitas.find((x) => x.chave === "servicos").qtd, 2, "só os pagos; o presente vem à parte");
  assert.equal(dia.atendimentos, 3, "o dia a dia conta todos os atendimentos");
  assert.equal(por(dia.custos).comissoes, 53);
  assert.equal(por(dia.custos).taxasCartao, 0);
  assert.deepEqual([dia.faturamento, dia.custo, dia.lucro], [80, 53, 27]);
  assert.deepEqual(dia.presente, { valor: 45, qtd: 1 });
});

// ---------- servidor: marcar Realizado e corrigir a forma ----------
function rotasDoPedido(estado) {
  return [
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: () => ({ corpo: [estado.atual] }) },
    { metodo: "GET", padrao: /rest[/]v1[/]servicos_precos[?]/, resposta: { corpo: [{ preco: "45.00" }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]id=eq[.]/, resposta: { corpo: [{ comissao_pct: 40 }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: { corpo: [] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: (u, o, corpo) => ({ corpo: [{ ...estado.atual, ...corpo }] }) },
  ];
}

test("Realizado com Cartão presente: guarda o preço do serviço como valor e a % do barbeiro (a comissão sai normal)", async () => {
  const estado = { atual: { id: UUIDS.pedido, servico: "Corte", profissional_id: UUIDS.bruno, dia: A.hoje(), status: "confirmado", valor: null, forma_pagamento: null } };
  const chamadas = A.instalarFetch(rotasDoPedido(estado));
  const r = await A.chamar(pedido, { metodo: "PATCH", corpo: { id: UUIDS.pedido, status: "realizado", forma_pagamento: "presente" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const patch = chamadas.filter((c) => c.metodo === "PATCH").pop();
  assert.deepEqual([patch.corpo.status, patch.corpo.valor, patch.corpo.comissao_pct, patch.corpo.forma_pagamento], ["realizado", 45, 40, "presente"]);
  // Marcou outra forma por engano: o Ajustar troca para Cartão presente (com o caixa do dia aberto)
  estado.atual = { ...estado.atual, status: "realizado", valor: 45, forma_pagamento: "dinheiro" };
  const ajuste = await A.chamar(pedido, { metodo: "PATCH", corpo: { id: UUIDS.pedido, forma_pagamento: "presente" }, token: "token-dono" });
  assert.equal(ajuste.statusCode, 200, JSON.stringify(ajuste.body));
  assert.deepEqual(chamadas.filter((c) => c.metodo === "PATCH").pop().corpo, { forma_pagamento: "presente" });
});

// ---------- venda de produto: continua recusando ----------
const POMADA = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const VENDA = "e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1";
test("venda de produto: Cartão presente é recusado ao vender e ao ajustar a venda", async () => {
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]produtos[?]id=eq[.]/, resposta: { corpo: [{ id: POMADA, nome: "Pomada", ativo: true, estoque: 5, estoque_minimo: 1, preco: "35.00", custo: "18.00", preco_variavel: false }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]produto_movimentos[?]id=eq[.]/, resposta: { corpo: [{ id: VENDA, produto_id: POMADA, quantidade: -1, preco_unit: "35.00", custo_unit: "18.00", forma_pagamento: "dinheiro", dia: A.hoje() }] } },
  ]);
  const post = (corpo) => A.chamar(equipe, { metodo: "POST", query: { area: "produtos" }, token: "token-dono", corpo });
  let r = await post({ acao: "vender", id: POMADA, quantidade: 1, forma_pagamento: "presente" });
  assert.equal(r.statusCode, 400, JSON.stringify(r.body));
  r = await post({ acao: "ajustar-venda", id: VENDA, forma_pagamento: "presente" });
  assert.equal(r.statusCode, 400, JSON.stringify(r.body));
  assert.ok(!chamadas.some((c) => c.url.includes("produto_movimentar") || c.metodo === "PATCH"), "nada foi gravado");
  // E o banco também não aceita: a migração só acrescenta "presente" ao check dos atendimentos
  const sql = ler("supabase/fase51-cartao-presente.sql");
  assert.match(sql, /pedidos_forma_pagamento_check[\s\S]*'parcelado', 'presente'\)\);/);
  assert.ok(!sql.includes("alter table public.produto_movimentos"), "o check da venda de produto não muda");
  assert.ok(!/drop table|drop column|delete from|truncate/i.test(sql), "migração só aditiva");
});

// ---------- cliente: o presente não é gasto nem entra no ticket ----------
const ANA = "11111111-1111-4111-8111-111111111111";
test("cliente: a visita de presente conta como visita, mas não entra no gasto nem no ticket (lista e ficha)", async () => {
  const hoje = hojeBr();
  const d = (n) => somaDias(hoje, n);
  const cadastro = { id: ANA, nome: "Ana Souza", telefone: "81999990001", cpf: null, nascimento: null, observacao: "", profissional_id: null, origem: "painel", ultima_visita_externa: null, aceita_novidades: false, aceite_em: null, aceite_origem: null, saiu_em: null, criado_em: "2026-08-01T12:00:00Z" };
  A.instalarFetch([
    ...A.rotasDeConta(),
    { padrao: /\/rest\/v1\/clientes\?barbearia_id=eq\./, resposta: { corpo: [cadastro] } },
    { padrao: /\/rest\/v1\/pedidos\?barbearia_id=eq\.[^&]+&cliente_id=not\.is\.null/, resposta: (url) => {
      assert.ok(url.includes("forma_pagamento"), "a lista lê a forma de pagamento");
      return { corpo: [
        { cliente_id: ANA, dia: d(-40), status: "realizado", valor: "40", profissional_id: UUIDS.bruno, forma_pagamento: "pix" },
        { cliente_id: ANA, dia: d(-20), status: "realizado", valor: "60", profissional_id: UUIDS.bruno, forma_pagamento: "presente" },
      ] };
    } },
    { padrao: /\/rest\/v1\/profissionais\?barbearia_id=eq\./, resposta: { corpo: [{ id: UUIDS.bruno, nome: "Bruno" }] } },
    { padrao: /\/rest\/v1\/produto_movimentos\?barbearia_id=eq\./, resposta: { corpo: [] } },
  ]);
  const r = await A.chamar(equipe, { query: { area: "clientes" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const ana = r.body.clientes.find((c) => c.id === ANA);
  assert.deepEqual([ana.gasto, ana.gastoServicos, ana.ticket, ana.visitas], [40, 40, 40, 2], "o corte de presente é visita, não gasto");

  // Ficha: a soma do consumo lê a forma e deixa o presente de fora
  A.instalarFetch([
    ...A.rotasDeConta(),
    { padrao: /\/rest\/v1\/clientes\?id=eq\./, resposta: { corpo: [cadastro] } },
    { padrao: /\/rest\/v1\/pedidos\?cliente_id=eq\./, resposta: (url) => ({ corpo: url.includes("valor=gt.0")
      ? (assert.ok(url.includes("select=valor,forma_pagamento")), [{ valor: "40", forma_pagamento: "pix" }, { valor: "60", forma_pagamento: "presente" }])
      : [] }) },
    { padrao: /\/rest\/v1\/campanha_envios\?/, resposta: { corpo: [] } },
    { padrao: /\/rest\/v1\/atendimentos_externos\?/, resposta: { corpo: [] } },
    { padrao: /\/rest\/v1\/produto_movimentos\?cliente_id=eq\./, resposta: { corpo: [] } },
  ]);
  const f = await A.chamar(equipe, { query: { area: "clientes", id: ANA }, token: "token-dono" });
  assert.equal(f.statusCode, 200, JSON.stringify(f.body));
  assert.deepEqual([f.body.consumo.servicos, f.body.consumo.atendimentos, f.body.consumo.ticket], [40, 1, 40]);
});

// ---------- telas: o nome "Cartão presente" no Realizado, no Ajustar, no caixa e no Financeiro ----------
test("telas: Cartão presente aparece ao marcar Realizado e no Ajustar do atendimento, nunca na venda de produto", () => {
  const comum = ler("painel-comum.js");
  assert.ok(comum.includes('P.FORMAS_ATENDIMENTO = P.FORMAS.concat([["presente", "Cartão presente"]]);'));
  assert.ok(comum.includes('P.formaNome = function (v) { var f = P.FORMAS_ATENDIMENTO.filter('), "o nome aparece no caixa e na agenda");
  assert.ok(comum.includes('h("div", { class: "formas-pag" }, P.FORMAS_ATENDIMENTO.map('), "a pergunta do Realizado (agenda e Ajustar do caixa)");
  assert.ok(!/P\.FORMAS = \[[^\n]*presente/.test(comum), "a lista da venda de produto não tem o presente");
  const agenda = ler("painel-agenda.js");
  assert.ok(agenda.includes('[h("option", { value: "", texto: "Não informada" })].concat(P.FORMAS_ATENDIMENTO.map('), "o Valor do atendimento realizado");
  assert.ok(agenda.includes('[h("option", { value: "", texto: "Escolha" })].concat(P.FORMAS.map('), "a venda de produto pela agenda continua sem o presente");
  const caixa = ler("painel-caixa.js");
  assert.ok(caixa.includes('function textoPresente(valor, qtd) { return "Cartão presente: " + P.brl(valor)'));
  assert.ok(caixa.includes('" (não entra dinheiro)."'));
  assert.ok(caixa.includes("r.entradas.presente ? h(\"p\", { class: \"nota p\", texto: textoPresente(r.entradas.presente) }) : null"), "na conta da gaveta");
  assert.ok(caixa.includes("if (r.presente && r.presente.valor) notas.unshift(textoPresente(r.presente.valor, r.presente.qtd)"), "no resultado do dia");
  assert.ok(caixa.includes('p.presente ? "cartão presente " + P.brl(p.presente) : ""'), "no cartão de comissões");
  const fin = ler("financeiro.html");
  assert.ok(fin.includes('if (p.presente) c.appendChild(el("span", "note", "Cartão presente: " + brl(p.presente)'), "no resumo do Financeiro");
  assert.ok(fin.includes('(p.presente ? " · cartão presente " + brl(p.presente) : "")'), "na comissão de cada barbeiro");
  assert.ok(!/var FORMAS = \[[^\n]*presente/.test(fin), "a venda de produto do Financeiro continua sem o presente");
});
