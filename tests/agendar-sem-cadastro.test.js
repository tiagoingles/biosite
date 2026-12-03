// Agendar sem cadastro (pedido da Dom Manolo, 02/12): quem ligou ou passou no balcão entra na agenda só com o nome, sem ir
// para a carteira de clientes. O WhatsApp é opcional; sem ele ninguém é avisado, e a tela diz isso.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const pedido = require("../api/pedido");

const { UUIDS } = A;
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("agendar só com o nome: entra confirmado, sem cliente na carteira e sem guardar telefone (dono e barbeiro)", async () => {
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { padrao: /\/rest\/v1\/servicos_precos\?barbearia_id=eq\.[^&]+&nome=eq\.Corte&select=nome/, resposta: { corpo: [{ nome: "Corte" }] } },
    { padrao: /\/rest\/v1\/servicos_precos\?barbearia_id=eq\.[^&]+&nome=eq\.Corte&select=preco/, resposta: { corpo: [{ preco: "40" }] } },
    { padrao: /\/rest\/v1\/profissionais\?id=eq\./, resposta: (url) => ({ corpo: [url.includes(UUIDS.rafael) ? { id: UUIDS.rafael, nome: "Rafael" } : { id: UUIDS.bruno, nome: "Bruno" }] }) },
    { padrao: /\/rest\/v1\/barbearias\?id=eq\./, resposta: { corpo: [{ slug: "gw-teste" }] } },
    { padrao: /\/rest\/v1\/bloqueios\?/, resposta: { corpo: [] } },
    { padrao: /\/rest\/v1\/rpc\/criar_pedido/, resposta: { corpo: { id: UUIDS.pedido } } },
    { padrao: /\/rest\/v1\/pedidos\?id=eq\./, resposta: { corpo: [{ id: UUIDS.pedido, codigo: "ABCD", servico: "Corte", profissional: "Bruno", profissional_id: UUIDS.bruno, dia: A.daquiA(1), horario: "10:00:00", duracao_min: 40, cliente: "Edu", status: "confirmado", valor: 40, cliente_id: null, clientes: null }] } },
  ]);
  // O painel nunca manda o telefone para o servidor; se mandar, ele também não guarda
  const corpo = { acao: "agendar", servico: "Corte", cliente: "Edu", telefone: "81999990000", dia: A.daquiA(1), horario: "10:00", duracao: 40, profissionalId: UUIDS.rafael };
  for (const token of ["token-dono", "token-bruno"]) {
    const r = await A.chamar(pedido, { metodo: "POST", corpo, token });
    assert.equal(r.statusCode, 201, JSON.stringify(r.body));
    assert.equal(r.body.pedido.cliente_id, null, "fora da carteira");
  }
  const criados = chamadas.filter((c) => c.url.includes("criar_pedido")).map((c) => c.corpo.p);
  assert.equal(criados.length, 2);
  criados.forEach((p) => {
    assert.equal(p.cliente, "Edu");
    assert.equal(p.status, "confirmado");
    assert.equal(p.telefone, undefined, "o número não é gravado no atendimento");
  });
  assert.ok(!chamadas.some((c) => /rest\/v1\/clientes/.test(c.url)), "nenhuma leitura nem escrita na carteira de clientes");
  assert.ok(!chamadas.some((c) => c.metodo === "PATCH"), "sem cliente escolhido, nada é ligado à ficha de ninguém");
});

test("agendar sem cadastro na tela: só o nome basta, WhatsApp opcional e o aviso diz que sem ele ninguém é avisado", () => {
  const js = ler("painel-agenda.js");
  // O campo e o texto que explica, ao lado do cliente (some quando escolhe alguém da carteira ou cadastra um novo)
  assert.ok(js.includes('"WhatsApp do cliente (opcional)", semTel'), "campo do WhatsApp opcional");
  assert.ok(/novoBox,\s*semBox,/.test(js), "o campo fica logo abaixo do cliente");
  assert.ok(js.includes("function semCadastro() { return agendar && !escolhido && !novo; }"), "vale quando não escolheu da carteira nem pediu para cadastrar; o encaixe fica como antes");
  assert.ok(js.includes("Escreva só o nome: não precisa cadastrar."), "a janela diz que dá para agendar só com o nome");
  // (o atendimento que ficou de fora, pela aba Caixa, também: pedido do Tiago, 03/12)
  assert.ok(js.includes("Dá para \" + (agendar ? \"agendar\" : fora ? \"registrar o atendimento\" : \"registrar o encaixe\") + \" só com o nome, sem cadastrar."), "quem não achou na carteira vê que pode seguir só com o nome");
  assert.ok(js.includes("Sem cadastro: entra só na agenda, não na carteira de clientes. Sem o WhatsApp, o cliente não recebe aviso do horário"), "sem número: avisa antes de agendar que ninguém será avisado");
  assert.ok(js.includes("O número serve só para mandar a confirmação agora e não fica guardado."), "com número: diz que ele não fica guardado");
  // O número digitado precisa ser um WhatsApp de verdade (DDD + número, com ou sem 55)
  assert.ok(js.includes('semCadastro() && semTel.value.trim() && (zapSem().length < 10 || zapSem().length > 11)) return "Confira o WhatsApp: DDD e número."'), "confere o número");
  assert.ok(js.includes('d.length > 11 && d.indexOf("55") === 0 ? d.slice(2) : d'), "aceita o número com 55 na frente");
  // Depois de agendar: sem número não há WhatsApp para oferecer e o aviso diz isso; com número, abre a conversa dele (só desta vez)
  assert.ok(js.includes('semZap = soNome && !zapDele'), "sem cadastro e sem número");
  assert.ok(js.includes('(semZap ? " Sem WhatsApp, o cliente não recebe aviso." : "")'), "o aviso depois de agendar");
  assert.ok(js.includes("agendar && res && res.pedido && !semZap"), "sem número, não oferece o WhatsApp");
  assert.ok(js.includes("Object.assign({}, msg, { clientes: { telefone: zapDele } })"), "com número, a conversa já abre no número digitado");
  // O servidor segue como antes: o cliente da carteira só entra se for escolhido
  assert.ok(js.includes("if (escolhido) corpo.clienteId = escolhido.id;") && !js.includes("corpo.telefone"), "o telefone digitado não vai para o servidor");
});
