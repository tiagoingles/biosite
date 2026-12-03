// Caixa que não fechava (Dom Manolo, 02/12): o aviso lista cada atendimento sem Realizado (hora, barbeiro, cliente,
// serviço) e deixa resolver ali mesmo; o fechamento diz que a gaveta é só dinheiro; a forma de pagamento de um
// atendimento realizado se corrige enquanto o caixa do dia está aberto.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const equipe = require("../api/equipe");
const pedido = require("../api/pedido");

const { UUIDS } = A;
const CAIXA = "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0";
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

function linha(extra) {
  return { id: "p1", dia: A.hoje(), status: "realizado", horario: "10:00:00", horario_fim: "11:00:00", duracao_min: 60, cliente: "Ana", servico: "Corte", profissional: "Bruno", profissional_id: UUIDS.bruno, valor: "55.00", forma_pagamento: "pix", clube_assinante_id: null, ...extra };
}

test("caixa: a tela recebe cada atendimento sem Realizado (hora, barbeiro, cliente, serviço) e os realizados com a forma de pagamento", async () => {
  const pedidos = [
    linha({ id: "p3", horario: "18:00:00", horario_fim: "19:00:00", status: "confirmado", cliente: "Edu", servico: "Barba + Cabelo", profissional: "João Vitor", forma_pagamento: null }),
    linha({ id: "p1" }),
    linha({ id: "p2", horario: "09:30:00", horario_fim: "10:00:00", duracao_min: 30, cliente: "Beto", forma_pagamento: "dinheiro", valor: "40.00" }),
    linha({ id: "p4", horario: "12:00:00", status: "avulso", cliente: "Caio", forma_pagamento: null, valor: null }),
  ];
  A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]barbearia_id=eq[.][^&]+&dia=eq[.]/, resposta: { corpo: [{ id: CAIXA, dia: A.hoje(), troco: "0.00", aberto_em: new Date().toISOString(), fechado_em: null }] } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]/, resposta: { corpo: pedidos } },
    { metodo: "GET", padrao: /rest[/]v1[/]produto_movimentos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]caixa_movimentos[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]profissionais[?]/, resposta: { corpo: [] } },
  ]);
  const r = await A.chamar(equipe, { query: { area: "caixa" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(r.body.pendentes, 2, "a contagem de sempre continua");
  assert.deepEqual(
    r.body.semRealizado.map((p) => [p.id, p.horario, p.profissional, p.cliente, p.servico, p.valor, p.status]),
    [["p4", "12:00", "Bruno", "Caio", "Corte", null, "avulso"], ["p3", "18:00", "João Vitor", "Edu", "Barba + Cabelo", 55, "confirmado"]],
    "por horário, com o que o painel precisa para marcar Realizado"
  );
  assert.deepEqual(r.body.realizados.map((p) => [p.id, p.horario, p.forma_pagamento, p.valor]), [["p2", "09:30", "dinheiro", 40], ["p1", "10:00", "pix", 55]]);
  assert.equal(r.body.total, 95, "o que não foi realizado continua fora da conta");
  assert.equal(r.body.entradas.dinheiro, 40);
  assert.equal(r.body.entradas.pix, 55);
});

test("pagamento: corrigir a forma de um atendimento realizado vale só com o caixa do dia aberto", async () => {
  let fechado = false;
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]caixas[?]/, resposta: () => ({ corpo: fechado ? [{ id: CAIXA }] : [] }) },
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: { corpo: [{ id: UUIDS.pedido, status: "realizado", profissional_id: UUIDS.bruno, dia: A.hoje(), servico: "Corte", valor: "40.00", forma_pagamento: "pix" }] } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: (u, o, corpo) => ({ corpo: [{ id: UUIDS.pedido, ...corpo }] }) },
  ]);
  const mudar = (forma) => A.chamar(pedido, { metodo: "PATCH", corpo: { id: UUIDS.pedido, forma_pagamento: forma }, token: "token-dono" });
  const patches = () => chamadas.filter((c) => c.metodo === "PATCH");
  let r = await mudar("dinheiro");
  assert.equal(r.statusCode, 200, "caixa aberto (ou nunca aberto): corrige");
  assert.equal(patches().pop().corpo.forma_pagamento, "dinheiro");
  const confere = chamadas.find((c) => c.url.includes("/caixas?"));
  assert.ok(confere.url.includes("dia=eq." + A.hoje()) && confere.url.includes("fechado_em=not.is.null"), "olha se o caixa DAQUELE dia foi fechado");
  fechado = true;
  const antes = patches().length;
  r = await mudar("credito");
  assert.equal(r.statusCode, 409, "caixa fechado: não muda a forma");
  assert.match(r.body.message, /caixa de \d\d\/\d\d já foi fechado.*Reabra o caixa/);
  assert.equal(patches().length, antes, "nada foi gravado");
  r = await mudar("pix");
  assert.equal(r.statusCode, 200, "a mesma forma que já estava não é correção");
  r = await A.chamar(pedido, { metodo: "PATCH", corpo: { id: UUIDS.pedido, valor: "45,00" }, token: "token-dono" });
  assert.equal(r.statusCode, 200, "o valor segue como antes");
});

test("caixa na tela: lista os atendimentos sem Realizado com três jeitos de resolver; o fechamento separa Pix e cartão", () => {
  const aba = ler("painel-caixa.js");
  assert.ok(aba.includes("function cartaoSemRealizado") && aba.includes("j.semRealizado"), "o aviso lista os atendimentos");
  assert.ok(aba.includes('p.horario + " · " + (p.profissional') && aba.includes("p.cliente, p.servico"), "hora, barbeiro, cliente e serviço");
  assert.ok(aba.includes("P.realizado(p, contextoDaAgenda()") && aba.includes("P.naoRealizado(p, contextoDaAgenda())"), "Realizado (com a forma de pagamento) e Não realizado ali mesmo");
  assert.ok(aba.includes('"/api/pedido?dia=" + p.dia') && aba.includes("window.Quadro.abrirDetalhes(achado"), "Abrir o atendimento: a mesma janela da agenda, no dia certo");
  assert.ok(aba.includes("recarregar: function () { if (c.recarregar) c.recarregar(); carregar(); }"), "depois de resolver, o caixa recarrega");
  assert.ok(aba.includes("Dinheiro contado na gaveta: só notas e moedas") && aba.includes("Fora da gaveta, não conte:"), "fechamento: a gaveta é só dinheiro; Pix e cartão à parte");
  assert.ok(aba.includes("Sobrou o mesmo valor do Pix e do cartão"), "avisa quando somaram o Pix no dinheiro contado");
  assert.ok(aba.includes("function ajustarAtendimento") && aba.includes("corpo.forma_pagamento = r.forma") && aba.includes("c.fechado_em"), "corrigir a forma de pagamento, só com o caixa aberto");
  assert.ok(!aba.includes('location.hash = "#agenda"'), "o aviso não depende mais de achar o dia na agenda");
  const ag = ler("painel-agenda.js");
  assert.ok(ag.includes("P.realizado = realizado;") && ag.includes("P.naoRealizado = naoRealizado;"), "a agenda empresta as janelas ao caixa");
  assert.ok(ler("painel-quadro.js").includes("abrirDetalhes: abrirDetalhes"), "o quadro empresta a janela do atendimento");
  assert.ok(ler("painel-dono.html").includes("window.Caixa.configurar({ ctx: ctx })"), "o painel passa os serviços e a equipe ao caixa");
});
