// Atendimento que ficou de fora da agenda (pedido do Tiago, 03/12): na aba Caixa, com o caixa aberto, o dono registra o
// atendimento no dia do caixa (pode ser um dia que passou e ficou aberto) e, gravado, o painel já pergunta como o cliente
// pagou cada serviço (o mesmo Realizado da agenda). No servidor é o encaixe de sempre; com vários serviços, a resposta
// também traz os ids de cada um, na ordem das linhas.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const A = require("./ajuda");
const pedido = require("../api/pedido");

const { UUIDS } = A;
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

function rotas(gravados) {
  return [
    ...A.rotasDeConta(),
    { padrao: /servicos_precos[?]barbearia_id=eq[.][^&]+&nome=eq[.][^&]+&select=nome/, resposta: { corpo: [{ nome: "x" }] } },
    { padrao: /servicos_precos[?]barbearia_id=eq[.][^&]+&nome=eq[.][^&]+&select=preco/, resposta: { corpo: [{ preco: "45" }] } },
    { padrao: /rest[/]v1[/]profissionais[?]id=eq[.]/, resposta: (u) => ({ corpo: [u.includes(UUIDS.rafael) ? { id: UUIDS.rafael, nome: "Rafael" } : { id: UUIDS.bruno, nome: "Bruno" }] }) },
    { padrao: /rest[/]v1[/]barbearias[?]id=eq[.]/, resposta: { corpo: [{ slug: "gw-teste" }] } },
    { padrao: /rest[/]v1[/]bloqueios[?]/, resposta: { corpo: [] } },
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]barbearia_id=eq[.][^&]+&dia=eq[.]/, resposta: { corpo: [] } },
    { padrao: /rest[/]v1[/]rpc[/]criar_pedido/, resposta: (u, op, c) => { gravados.push(c.p); return { corpo: { id: "id-" + c.p.profissional + "-" + c.p.horario.replace(":", "") } }; } },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]id=/, resposta: { status: 204 } },
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: (u) => ({ corpo: [{ id: u.match(/id=eq\.([^&]+)/)[1], servico: "Corte", status: "avulso", valor: 45 }] }) },
  ];
}
const registrar = (corpo) => A.chamar(pedido, { metodo: "POST", token: "token-dono", corpo: { acao: "avulso", cliente: "Marcos", ...corpo } });

test("um serviço num dia que passou (o caixa que ficou aberto): entra como encaixe naquele dia, com o preço cadastrado", async () => {
  const gravados = [];
  A.instalarFetch(rotas(gravados));
  const dia = A.daquiA(-1);
  const r = await registrar({ dia, servico: "Corte", profissionalId: UUIDS.bruno, horario: "15:30", duracao: 30 });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  assert.deepEqual(gravados.map((p) => [p.dia, p.horario, p.status, p.valor, p.servico, p.profissional]), [[dia, "15:30", "avulso", 45, "Corte", "Bruno"]]);
  assert.equal(r.body.pedido.id, "id-Bruno-1530", "o atendimento criado volta inteiro: o caixa pergunta como pagou");
  assert.ok(!("ids" in r.body) && !("criados" in r.body), "um serviço: a resposta é a de sempre");
});

test("vários serviços: a resposta traz os ids do dia na ordem das linhas, para o caixa perguntar como pagou cada um", async () => {
  const gravados = [];
  A.instalarFetch(rotas(gravados));
  const r = await registrar({
    dia: A.daquiA(-2),
    itens: [
      { servico: "Corte", profissionalId: UUIDS.bruno, horario: "15:30", duracao: 30 },
      { servico: "Barba", profissionalId: UUIDS.bruno, horario: "16:00", duracao: 30 },
      { servico: "Corte infantil", profissionalId: UUIDS.rafael, horario: "15:30", duracao: 30, paraQuem: "filho", paraNome: "Pedro" },
    ],
  });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  assert.equal(r.body.criados, 3);
  assert.deepEqual(r.body.ids, ["id-Bruno-1530", "id-Bruno-1600", "id-Rafael-1530"]);
  assert.equal(r.body.pedido.id, r.body.ids[0], "o primeiro é o que volta inteiro");
  assert.ok(gravados.every((p) => p.status === "avulso"), "todos como encaixe");
});

test("tela: Registrar atendimento no caixa aberto abre o encaixe no dia do caixa e pergunta como pagou cada serviço", () => {
  const caixa = ler("painel-caixa.js");
  for (const t of [
    "el.entradas.hidden = !c || !!c.fechado_em;", // o cartão aparece com o caixa aberto, mesmo sem nenhum Realizado
    "\"Registrar atendimento\"",
    "Algum ficou de fora da agenda? Toque em Registrar atendimento.",
    "P.atendimentoDeFora(ctx, { dia: j.dia, aoRegistrar: function (res, itens) { perguntarComoPagou(res, itens || [], ctx); } });",
    "var ids = res && res.ids ? res.ids : pedido ? [pedido.id] : [];",
    "return P.realizado(p, ctx);",
  ]) assert.ok(caixa.includes(t), t);
  assert.doesNotMatch(caixa, /el\.entradas\.hidden = [^;]*lista\.length/, "não some quando ainda não há atendimento com Realizado");

  const agenda = ler("painel-agenda.js");
  for (const t of [
    "P.atendimentoDeFora = function (ctx, padrao) { return marcar(ctx, padrao, \"fora\"); };",
    "var agendar = modo === \"agendar\", fora = modo === \"fora\";",
    "\"Atendimento que ficou de fora\"",
    "fora ? null : h(\"label\", { class: \"campo\" }, [\"Dia\", dia])", // o dia é o do caixa
    "horario: padrao.horario || (agendar || fora ? \"\" : agoraHm)", // sem horário sugerido
    "var repetir = ctx.dono && !fora ?", // não repete
    "\"Esse horário ainda não chegou. Coloque a hora em que o atendimento foi feito.\"",
    "if (padrao.aoRegistrar) padrao.aoRegistrar(res, itens);",
    // O Realizado devolve a promessa: um serviço depois do outro
    "return P.perguntarForma(\"Como o cliente pagou?\", p.servico, { valor: padrao, gorjeta: p.gorjeta })",
    "return encerrar(p, corpo, ctx, botao);",
  ]) assert.ok(agenda.includes(t), t);

  assert.match(ler("lib/pedidos-painel.js"), /\.\.\.\(linhas\.length > 1 \? \{ criados, ids: idsDaLinha\.map\(\(x\) => x\[0\]\) \} : \{\}\)/);
  assert.match(ler("scripts/previa.js"), /ids: criados\.filter\(\(n\) => n\.dia === b\.dia\)\.map\(\(n\) => n\.id\)/, "a prévia responde igual");
});
