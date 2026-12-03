// Fase 44 (pedido do Tiago, 02/12): a venda de produto pode ficar ligada a um cliente da carteira, para a compra entrar no
// histórico dele junto com os atendimentos. Pensado na peça da prótese, vale para qualquer produto. Só o dono escolhe o cliente.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const A = require("./ajuda");
const equipe = require("../api/equipe");

const { UUIDS } = A;
const POMADA = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const PROTESE = "d4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4";
const CLIENTE = "e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5";
const OUTRO_CLIENTE = "f6f6f6f6-f6f6-4f6f-8f6f-f6f6f6f6f6f6";
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

// Produtos da barbearia (uma pomada e a peça de preço variável), a carteira (um cliente) e a venda no banco
function rotas() {
  const catalogo = {
    [POMADA]: { id: POMADA, nome: "Pomada", ativo: true, estoque: 4, estoque_minimo: 1, preco_variavel: false },
    [PROTESE]: { id: PROTESE, nome: "Prótese capilar", ativo: true, estoque: 0, estoque_minimo: 0, preco_variavel: true },
  };
  return [
    { metodo: "GET", padrao: /\/rest\/v1\/produtos\?id=eq\./, resposta: (url) => { const id = Object.keys(catalogo).find((i) => url.includes(i)); return { corpo: id && url.includes(UUIDS.barbearia) ? [catalogo[id]] : [] }; } },
    { metodo: "GET", padrao: /\/rest\/v1\/clientes\?id=eq\./, resposta: (url) => ({ corpo: url.includes(CLIENTE) && url.includes(`barbearia_id=eq.${UUIDS.barbearia}`) ? [{ id: CLIENTE, nome: "Marcos Lima" }] : [] }) },
    { padrao: /\/rest\/v1\/rpc\/produto_movimentar/, resposta: { corpo: { estoque: 3, minimo: 1, cruzou: false } } },
    ...A.rotasDeConta(),
  ];
}
const post = (corpo, token = "token-dono") => A.chamar(equipe, { metodo: "POST", query: { area: "produtos" }, token, corpo });
const gravados = (chamadas) => chamadas.filter((c) => c.url.includes("produto_movimentar")).map((c) => c.corpo.p);

test("venda ligada ao cliente: o dono escolhe quem comprou e a venda grava o cliente (produto normal e peça de preço variável)", async () => {
  const chamadas = A.instalarFetch(rotas());
  let r = await post({ acao: "vender", id: POMADA, quantidade: 2, forma_pagamento: "pix", clienteId: CLIENTE });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  assert.equal(r.body.cliente, "Marcos Lima", "a resposta diz para quem foi");
  let mov = gravados(chamadas).at(-1);
  assert.deepEqual([mov.tipo, mov.quantidade, mov.cliente_id], ["venda", 2, CLIENTE]);
  const consulta = chamadas.find((c) => /\/rest\/v1\/clientes\?/.test(c.url)).url;
  assert.ok(consulta.includes(`id=eq.${CLIENTE}`) && consulta.includes(`barbearia_id=eq.${UUIDS.barbearia}`), "o cliente tem de ser da carteira desta barbearia: " + consulta);
  // A peça da prótese: custo e preço da venda, mais o cliente
  r = await post({ acao: "vender", id: PROTESE, custo: "1450", preco: "3200", forma_pagamento: "pix", clienteId: CLIENTE });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  mov = gravados(chamadas).at(-1);
  assert.deepEqual([mov.custo_unit, mov.preco_unit, mov.cliente_id], [1450, 3200, CLIENTE]);
  assert.deepEqual([r.body.cliente, r.body.lucro], ["Marcos Lima", 1750]);
});

test("venda sem cliente continua igual: nada de cliente no que é gravado, e cliente vazio vale como nenhum", async () => {
  const chamadas = A.instalarFetch(rotas());
  for (const extra of [{}, { clienteId: "" }, { clienteId: null }]) {
    const r = await post({ acao: "vender", id: POMADA, quantidade: 1, forma_pagamento: "pix", ...extra });
    assert.equal(r.statusCode, 201, JSON.stringify(extra) + " -> " + JSON.stringify(r.body));
    assert.equal(r.body.cliente, undefined);
  }
  assert.ok(gravados(chamadas).length === 3 && gravados(chamadas).every((m) => !("cliente_id" in m)));
  assert.ok(!chamadas.some((c) => /\/rest\/v1\/clientes\?/.test(c.url)), "nem consulta a carteira");
});

test("venda ligada ao cliente: id quebrado, cliente de fora da carteira ou barbeiro escolhendo cliente é recusado e nada é gravado", async () => {
  const chamadas = A.instalarFetch(rotas());
  const base = { acao: "vender", id: POMADA, quantidade: 1, forma_pagamento: "pix" };
  assert.equal((await post({ ...base, clienteId: "nao-e-um-id" })).statusCode, 400);
  assert.equal((await post({ ...base, clienteId: OUTRO_CLIENTE })).statusCode, 404, "cliente que não é da carteira desta barbearia");
  const barbeiro = await post({ ...base, clienteId: CLIENTE }, "token-bruno");
  assert.equal(barbeiro.statusCode, 403, "a carteira é do dono");
  assert.match(barbeiro.body.message, /dono/);
  assert.equal(gravados(chamadas).length, 0, "nenhuma venda gravada");
  assert.equal((await post(base, "token-bruno")).statusCode, 201, "o barbeiro continua vendendo, sem cliente");
});

test("ficha do cliente: as compras entram junto com as visitas, sem custo nem lucro", async () => {
  const cliente = { id: CLIENTE, nome: "Marcos Lima", telefone: "81999990009", cpf: null, nascimento: null, observacao: "", profissional_id: null, origem: "painel", ultima_visita_externa: null, aceita_novidades: false, aceite_em: null, aceite_origem: null, saiu_em: null, criado_em: "2026-11-18T12:00:00Z", externo: null };
  const base = (compras) => [
    { padrao: /\/rest\/v1\/clientes\?id=eq\./, resposta: { corpo: [cliente] } },
    { padrao: /\/rest\/v1\/pedidos\?cliente_id=eq\./, resposta: { corpo: [{ id: "p1", dia: "2026-12-02", horario: "10:00", servico: "Aplicação de prótese", profissional: "Bruno", profissional_id: UUIDS.bruno, status: "realizado", valor: "800.00" }] } },
    { padrao: /\/rest\/v1\/campanha_envios\?/, resposta: { corpo: [] } },
    { padrao: /\/rest\/v1\/atendimentos_externos\?/, resposta: { corpo: [] } },
    { padrao: /\/rest\/v1\/produto_movimentos\?cliente_id=eq\./, resposta: compras },
    ...A.rotasDeConta(),
  ];
  const chamadas = A.instalarFetch(base({ corpo: [
    { id: "m1", dia: "2026-12-02", quantidade: -1, preco_unit: "3200.00", custo_unit: "1450.00", forma_pagamento: "pix", criado_em: "2026-12-02T15:00:00Z", produtos: { nome: "Prótese capilar" } },
    { id: "m2", dia: "2026-11-20", quantidade: -2, preco_unit: "35.00", forma_pagamento: null, criado_em: "2026-11-20T13:00:00Z", produtos: { nome: "Pomada" } },
  ] }));
  const r = await A.chamar(equipe, { query: { area: "clientes", id: CLIENTE }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.produtos, [
    { id: "m1", dia: "2026-12-02", produto: "Prótese capilar", unidades: 1, valor: 3200, forma: "pix" },
    { id: "m2", dia: "2026-11-20", produto: "Pomada", unidades: 2, valor: 70, forma: null },
  ]);
  assert.equal(r.body.visitas.length, 1, "os atendimentos continuam onde estavam");
  assert.ok(!JSON.stringify(r.body.produtos).includes("custo"), "o custo não vai para a ficha");
  const consulta = chamadas.find((c) => /produto_movimentos\?cliente_id=eq\./.test(c.url)).url;
  assert.ok(consulta.includes(`cliente_id=eq.${CLIENTE}`) && consulta.includes(`barbearia_id=eq.${UUIDS.barbearia}`) && consulta.includes("tipo=eq.venda"), consulta);
  // Se a leitura das compras falhar, a ficha abre do mesmo jeito, só sem elas
  A.instalarFetch(base({ status: 500, corpo: { message: "erro" } }));
  const sem = await A.chamar(equipe, { query: { area: "clientes", id: CLIENTE }, token: "token-dono" });
  assert.equal(sem.statusCode, 200, JSON.stringify(sem.body));
  assert.deepEqual([sem.body.produtos, sem.body.visitas.length], [[], 1]);
});

test("financeiro: cada venda de preço variável mostra para quem foi, e sem a carteira a lista continua", async () => {
  const hoje = A.hoje();
  const rotasFin = (clientes) => [
    ...A.rotasDeConta(),
    { padrao: /\/rest\/v1\/produtos\?barbearia_id=eq\./, resposta: { corpo: [{ id: PROTESE, nome: "Prótese capilar" }] } },
    { padrao: /\/rest\/v1\/produto_movimentos\?barbearia_id=eq\./, resposta: { corpo: [
      { id: "m1", produto_id: PROTESE, quantidade: -1, preco_unit: "3000.00", custo_unit: "1500.00", forma_pagamento: "pix", dia: hoje, criado_em: hoje + "T12:00:00Z", cliente_id: CLIENTE },
      { id: "m2", produto_id: PROTESE, quantidade: -1, preco_unit: "2500.00", custo_unit: "1200.00", forma_pagamento: "dinheiro", dia: hoje, criado_em: hoje + "T11:00:00Z", cliente_id: null },
    ] } },
    { padrao: /\/rest\/v1\/clientes\?barbearia_id=eq\./, resposta: clientes },
    { padrao: /\/rest\/v1\/(pedidos|despesas|insumos|insumo_movimentos|servicos_precos|profissionais|clube_pagamentos|caixa_movimentos|caixas)\?barbearia_id=eq\./, resposta: { corpo: [] } },
  ];
  const chamadas = A.instalarFetch(rotasFin({ corpo: [{ id: CLIENTE, nome: "Marcos Lima" }] }));
  const r = await A.chamar(equipe, { query: { area: "financeiro" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.variaveis.vendas.map((v) => [v.lucro, v.cliente]), [[1500, "Marcos Lima"], [1300, ""]], "a venda sem cliente fica sem nome");
  const busca = chamadas.find((c) => /\/rest\/v1\/clientes\?/.test(c.url)).url;
  assert.ok(busca.includes(`barbearia_id=eq.${UUIDS.barbearia}`) && busca.includes(`id=in.(${CLIENTE})`) && !busca.includes("null"), "só os clientes dessas vendas, só desta barbearia: " + busca);
  // A carteira não respondeu: as vendas e os valores continuam, só sem o nome
  A.instalarFetch(rotasFin({ status: 500, corpo: { message: "erro" } }));
  const sem = await A.chamar(equipe, { query: { area: "financeiro" }, token: "token-dono" });
  assert.equal(sem.statusCode, 200, JSON.stringify(sem.body));
  assert.deepEqual(sem.body.variaveis.vendas.map((v) => [v.lucro, v.cliente]), [[1500, ""], [1300, ""]]);
  // Nenhuma venda com cliente: nem consulta a carteira
  const nenhum = A.instalarFetch(rotasFin({ corpo: [] }).map((x) => (String(x.padrao).includes("produto_movimentos") ? { ...x, resposta: { corpo: [{ id: "m3", produto_id: PROTESE, quantidade: -1, preco_unit: "100.00", custo_unit: "50.00", dia: hoje, criado_em: hoje + "T10:00:00Z" }] } } : x)));
  assert.equal((await A.chamar(equipe, { query: { area: "financeiro" }, token: "token-dono" })).statusCode, 200);
  assert.ok(!nenhum.some((c) => /\/rest\/v1\/clientes\?/.test(c.url)));
});

test("banco: a fase 44 acrescenta o cliente na venda (apagar o cliente não apaga a venda) e a função grava e confere", () => {
  const sql = ler("supabase/fase44-venda-produto-cliente.sql");
  assert.match(sql, /alter table public\.produto_movimentos add column if not exists cliente_id uuid references public\.clientes\(id\) on delete set null/);
  assert.match(sql, /create or replace function public\.produto_movimentar\(p jsonb\)/);
  assert.match(sql, /v_cli uuid := nullif\(p->>'cliente_id', ''\)::uuid/);
  assert.match(sql, /clientes where id = v_cli and barbearia_id = v_barb/, "o cliente é da mesma barbearia");
  assert.equal((sql.match(/forma_pagamento, cliente_id\)/g) || []).length, 2, "os dois jeitos de vender gravam o cliente");
  assert.match(sql, /grant execute on function public\.produto_movimentar\(jsonb\) to service_role/);
});

test("telas: Vender produto tem o Cliente (opcional) só para o dono, e a ficha, o Financeiro e a prévia mostram a compra", () => {
  const agenda = ler("painel-agenda.js");
  assert.ok(agenda.includes("Cliente (opcional)") && agenda.includes("+ Cadastrar cliente novo"));
  assert.match(agenda, /ctx\.dono \? h\("label", \{ class: "campo" \}, \["Cliente \(opcional\)", cliente\]\) : null/, "o barbeiro não tem a carteira");
  assert.match(agenda, /\/api\/equipe\?area=clientes&busca=/);
  assert.match(agenda, /corpo\.clienteId = cliEscolhido\.id/);
  assert.ok(agenda.includes("Escolha o cliente na lista, ou apague o nome para vender sem cliente."), "nome digitado sem escolher não some em silêncio");
  assert.match(agenda, /acao: "salvar", nome: paraQuem/, "cliente novo entra na carteira antes da venda");
  const aba = require("./ajuda").lerAbaClientes();
  assert.ok(aba.includes("Visitas e produtos") && aba.includes("Produto comprado") && aba.includes("f.produtos"), "a ficha junta compras e visitas");
  const fin = ler("financeiro.html");
  assert.ok(fin.includes("Cliente (opcional)") && fin.includes("corpo.clienteId = clienteId") && fin.includes('"Cliente: " + x.cliente'));
  const D = require("../scripts/previa-dados");
  const f = D.financeiroPrevia();
  assert.ok(f.variaveis.vendas.some((v) => v.cliente === "Thiago Moura"), "a venda de exemplo do Financeiro da prévia tem cliente");
  assert.ok(D.comprasPrev.some((x) => x.cliente_id === "c2" && x.produto === "Prótese capilar"), "a ficha do Thiago Moura da prévia tem a compra");
});
