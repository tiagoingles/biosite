// Fase 46 (pedido do Tiago, 02/12): "quanto o cliente está consumindo". O gasto do cliente soma os serviços (atendimentos feitos) e os
// produtos que o dono ligou a ele na venda (fase 44). Serviços e produtos aparecem separados, e o ticket médio continua só dos
// atendimentos. Também: o campo "Cliente (opcional)" em toda venda de produto do dono no Financeiro, com cadastro de cliente novo.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const CL = require("../lib/clientes");
const { hojeBr, somaDias } = require("../lib/horarios");

const { UUIDS } = A;
const ANA = "11111111-1111-4111-8111-111111111111";
const BETO = "22222222-2222-4222-8222-222222222222";
const CAIO = "33333333-3333-4333-8333-333333333333";
const hoje = hojeBr();
const d = (n) => somaDias(hoje, n);
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const cadastro = (id, nome, telefone) => ({ id, nome, telefone, cpf: null, nascimento: null, observacao: "", profissional_id: null, origem: "painel", ultima_visita_externa: null, aceita_novidades: false, aceite_em: null, aceite_origem: null, saiu_em: null, criado_em: "2026-08-01T12:00:00Z" });

// A carteira (Ana, Beto e Caio), os atendimentos e as vendas de produto ligadas a eles. vendas: resposta da leitura dos produtos.
function rotasDaLista(vendas) {
  return [
    ...A.rotasDeConta(),
    { padrao: /\/rest\/v1\/clientes\?barbearia_id=eq\./, resposta: { corpo: [cadastro(ANA, "Ana Souza", "81999990001"), cadastro(BETO, "Beto Lima", "81999990002"), cadastro(CAIO, "Caio Reis", "81999990003")] } },
    { padrao: /\/rest\/v1\/pedidos\?barbearia_id=eq\.[^&]+&cliente_id=not\.is\.null/, resposta: { corpo: [
      { cliente_id: ANA, dia: d(-40), status: "realizado", valor: "40", profissional_id: UUIDS.bruno },
      { cliente_id: ANA, dia: d(-20), status: "realizado", valor: "60", profissional_id: UUIDS.bruno },
      { cliente_id: ANA, dia: d(3), status: "confirmado", valor: "50", profissional_id: UUIDS.bruno }, // ainda não foi: não é gasto
      { cliente_id: CAIO, dia: d(-10), status: "realizado", valor: "0", profissional_id: UUIDS.bruno }, // atendimento do clube (R$ 0)
    ] } },
    { padrao: /\/rest\/v1\/profissionais\?barbearia_id=eq\./, resposta: { corpo: [{ id: UUIDS.bruno, nome: "Bruno" }] } },
    { padrao: /\/rest\/v1\/produto_movimentos\?barbearia_id=eq\./, resposta: vendas },
  ];
}
const VENDAS = { corpo: [
  { cliente_id: ANA, quantidade: -2, preco_unit: "35.00" }, // duas pomadas
  { cliente_id: ANA, quantidade: -1, preco_unit: "3200.00" }, // a peça de prótese
  { cliente_id: BETO, quantidade: -1, preco_unit: "45.00" }, // comprou sem nunca ter feito atendimento
] };
const lista = (id, r) => r.body.clientes.find((c) => c.id === id);
const consumo = (c) => ({ gasto: c.gasto, servicos: c.gastoServicos, produtos: c.gastoProdutos, compras: c.compras, ticket: c.ticket });

test("lista de clientes: o gasto soma serviços e produtos, separados; o ticket continua só dos atendimentos", async () => {
  const chamadas = A.instalarFetch(rotasDaLista(VENDAS));
  const r = await A.chamar(equipe, { query: { area: "clientes" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(consumo(lista(ANA, r)), { gasto: 3370, servicos: 100, produtos: 3270, compras: 2, ticket: 50 }, "Ana: 40 + 60 de serviços, 70 + 3.200 de produtos");
  assert.deepEqual(consumo(lista(BETO, r)), { gasto: 45, servicos: 0, produtos: 45, compras: 1, ticket: 0 }, "Beto só comprou: não tem ticket de atendimento");
  assert.deepEqual(consumo(lista(CAIO, r)), { gasto: 0, servicos: 0, produtos: 0, compras: 0, ticket: 0 }, "atendimento de R$ 0 (clube) não é gasto");
  const consulta = chamadas.find((c) => c.url.includes("/rest/v1/produto_movimentos?")).url;
  for (const parte of [`barbearia_id=eq.${UUIDS.barbearia}`, "tipo=eq.venda", "cliente_id=not.is.null", `dia=gte.${d(-730)}`]) assert.ok(consulta.includes(parte), parte + " em " + consulta);
});

test("lista de clientes: se a leitura dos produtos falhar, a lista abre igual, só com os serviços", async () => {
  A.instalarFetch(rotasDaLista({ status: 500, corpo: { message: "erro" } }));
  const r = await A.chamar(equipe, { query: { area: "clientes" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(consumo(lista(ANA, r)), { gasto: 100, servicos: 100, produtos: 0, compras: 0, ticket: 50 });
  assert.equal(lista(BETO, r).gasto, 0);
});

test("ficha: o consumo usa todos os atendimentos pagos e todas as compras do cliente, não só os 60 que a ficha mostra", async () => {
  const cli = cadastro(ANA, "Ana Souza", "81999990001");
  const completa = (agregada, listagem) => (url) => ({ corpo: url.includes("select=valor") || url.includes("select=quantidade,preco_unit") ? agregada : listagem });
  const base = (pagos, vendas) => [
    { padrao: /\/rest\/v1\/clientes\?id=eq\./, resposta: { corpo: [cli] } },
    { padrao: /\/rest\/v1\/pedidos\?cliente_id=eq\./, resposta: completa(pagos.corpo, [{ id: "p1", dia: d(-5), horario: "10:00", servico: "Corte", profissional: "Bruno", profissional_id: UUIDS.bruno, status: "realizado", valor: "60.00" }]) },
    { padrao: /\/rest\/v1\/campanha_envios\?/, resposta: { corpo: [] } },
    { padrao: /\/rest\/v1\/atendimentos_externos\?/, resposta: { corpo: [] } },
    { padrao: /\/rest\/v1\/produto_movimentos\?cliente_id=eq\./, resposta: (url) => (url.includes("select=quantidade,preco_unit") ? vendas : { corpo: [] }) },
    ...A.rotasDeConta(),
  ];
  const pagos = { corpo: [{ valor: "800.00" }, { valor: "60.00" }, { valor: "40" }] };
  const chamadas = A.instalarFetch(base(pagos, { corpo: [{ quantidade: -1, preco_unit: "3200.00" }, { quantidade: -2, preco_unit: "35.00" }] }));
  const r = await A.chamar(equipe, { query: { area: "clientes", id: ANA }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.consumo, { atendimentos: 3, servicos: 900, compras: 2, produtos: 3270, total: 4170, ticket: 300 });
  const dos = (parte) => chamadas.filter((c) => c.url.includes(parte)).map((c) => c.url);
  const consultaPedidos = dos("/rest/v1/pedidos?").find((u) => u.includes("valor=gt.0"));
  for (const parte of [`cliente_id=eq.${ANA}`, `barbearia_id=eq.${UUIDS.barbearia}`, "status=eq.realizado", `dia=gte.${d(-730)}`, `dia=lte.${hoje}`]) assert.ok(consultaPedidos.includes(parte), parte + " em " + consultaPedidos);
  const consultaProdutos = dos("/rest/v1/produto_movimentos?").find((u) => u.includes("select=quantidade,preco_unit"));
  for (const parte of [`cliente_id=eq.${ANA}`, `barbearia_id=eq.${UUIDS.barbearia}`, "tipo=eq.venda", `dia=gte.${d(-730)}`]) assert.ok(consultaProdutos.includes(parte), parte + " em " + consultaProdutos);
  // Se uma das leituras do consumo falhar, a ficha abre sem o resumo (melhor do que um número errado)
  A.instalarFetch(base(pagos, { status: 500, corpo: { message: "erro" } }));
  const sem = await A.chamar(equipe, { query: { area: "clientes", id: ANA }, token: "token-dono" });
  assert.equal(sem.statusCode, 200, JSON.stringify(sem.body));
  assert.deepEqual([sem.body.consumo, sem.body.visitas.length], [null, 1]);
});

test("consumoDe: a conta que a lista e a ficha usam", () => {
  assert.deepEqual(CL.consumoDe([{ valor: "40" }, { valor: 60 }], [{ quantidade: -2, preco_unit: "35.50" }, { quantidade: -1, preco_unit: 3200 }]), { atendimentos: 2, servicos: 100, compras: 2, produtos: 3271, total: 3371, ticket: 50 });
  assert.deepEqual(CL.consumoDe([], []), { atendimentos: 0, servicos: 0, compras: 0, produtos: 0, total: 0, ticket: 0 });
  assert.deepEqual(CL.consumoDe([], [{ quantidade: -1, preco_unit: "45" }]), { atendimentos: 0, servicos: 0, compras: 1, produtos: 45, total: 45, ticket: 0 }, "só comprou: sem ticket");
  assert.equal(CL.consumoDe([{ valor: "10" }, { valor: "10" }, { valor: "11" }], []).ticket, 10.33, "ticket com duas casas");
});

test("a carteira continua só do dono: o barbeiro não lê o consumo nem a lista de compras", async () => {
  const chamadas = A.instalarFetch(rotasDaLista(VENDAS));
  const lis = await A.chamar(equipe, { query: { area: "clientes" }, token: "token-bruno" });
  const fic = await A.chamar(equipe, { query: { area: "clientes", id: ANA }, token: "token-bruno" });
  assert.deepEqual([lis.statusCode, fic.statusCode], [403, 403]);
  assert.ok(!chamadas.some((c) => c.url.includes("produto_movimentos")), "nenhuma leitura de produto");
});

test("telas: o Financeiro tem o Cliente (opcional) em todo produto, e a lista, a ficha e a planilha mostram serviços e produtos", () => {
  const fin = ler("financeiro.html");
  assert.ok((fin.match(/campoCliente\(\)/g) || []).length >= 3, "a caixa do cliente (definição, produto de preço fixo e produto de preço variável)");
  for (const t of ["+ Cadastrar cliente novo", "WhatsApp do cliente novo (opcional)", 'acao: "salvar"', "Desistir do cliente novo", "cli.validar()", "cli.resolver()", "venderUm(p, vender, forma.value, cli, data)", "venderVariavel(p, vender, pegou.input.value, vendeu.input.value, forma.value, cli, data)"]) assert.ok(fin.includes(t), "financeiro.html: " + t);
  assert.ok(fin.includes("Escolha o cliente na lista, ou apague o nome para vender sem cliente."), "nome digitado sem escolher não some em silêncio");
  const lis = ler("painel-clientes.js");
  assert.ok(lis.includes("function linhaConsumo(c)") && lis.includes('"Gastou "') && lis.includes("serviços ") && lis.includes(" + produtos "), "o cartão do cliente mostra o gasto separado");
  const ficha = ler("painel-clientes-ficha.js");
  for (const t of ["linhasConsumo(f.consumo)", '"Consumo"', '"Serviços"', '"Produtos"', '"Ticket médio"', "(só serviços)"]) assert.ok(ficha.includes(t), "painel-clientes-ficha.js: " + t);
  const plan = ler("painel-clientes-planilha.js");
  assert.ok(plan.indexOf('"Aceita novidades", "Gasto em serviços", "Gasto em produtos"') > -1, "as colunas novas ficam no fim da planilha");
  const D = require("../scripts/previa-dados");
  const thiago = D.clientesPrevia().clientes.find((c) => c.id === "c2");
  assert.deepEqual([thiago.gastoProdutos, thiago.compras, thiago.gasto], [3200, 1, thiago.gastoServicos + 3200], "a prévia tem um cliente que comprou");
});
