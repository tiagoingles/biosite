// Trocar barbeiro (pedido da Dom Manolo, 02/12): o cliente foi atendido por outro barbeiro, mesmo depois do horário
// e mesmo depois de marcar Realizado. A comissão vai para o barbeiro novo. Só o dono troca.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const A = require("./ajuda");
const pedido = require("../api/pedido");

const { UUIDS } = A;
const ler = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

// Atendimento de ontem, 18:00–19:00, do Bruno (como o do João Vitor que ficou sem Realizado)
function base(extra) {
  return { id: UUIDS.pedido, codigo: "ABCD", servico: "Barba + Cabelo", profissional: "Bruno", profissional_id: UUIDS.bruno, dia: A.daquiA(-1), horario: "18:00:00", horario_fim: "19:00:00", duracao_min: 60, cliente: "Edu", status: "confirmado", valor: 55, comissao_pct: null, ...extra };
}

function montar(o = {}) {
  const estado = { atual: o.atual || base(), outros: o.outros || [], rpc: o.rpc || null };
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: () => ({ corpo: [estado.atual] }) },
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]barbearia_id=eq[.][^&]+&profissional_id=eq[.]/, resposta: () => ({ corpo: estado.outros }) },
    { metodo: "GET", padrao: /rest[/]v1[/]servicos_precos[?]/, resposta: { corpo: [] } }, // serviço sem comissão própria (fase 52)
    { padrao: /rest[/]v1[/]profissionais[?]id=eq[.]/, resposta: (url) => ({ corpo: url.includes(UUIDS.rafael) && url.includes(UUIDS.barbearia) ? [{ id: UUIDS.rafael, nome: "Rafael", comissao_pct: "50.00" }] : [] }) },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: (u, op, corpo) => { estado.atual = { ...estado.atual, ...corpo }; return { corpo: [estado.atual] }; } },
    { padrao: /rest[/]v1[/]rpc[/]remarcar_pedido/, resposta: (u, op, c) => {
      const r = estado.rpc ? estado.rpc(c) : null;
      if (r) return { corpo: r };
      estado.atual = { ...estado.atual, profissional_id: c.p.profissional_id, profissional: c.p.profissional };
      return { corpo: { pedido: estado.atual } };
    } },
  ]);
  const trocar = (corpo, token = "token-dono") => A.chamar(pedido, { metodo: "POST", corpo: { acao: "barbeiro", id: UUIDS.pedido, ...corpo }, token });
  const rpcs = () => chamadas.filter((c) => c.url.includes("remarcar_pedido"));
  const patches = () => chamadas.filter((c) => c.metodo === "PATCH");
  return { estado, chamadas, trocar, rpcs, patches };
}

test("trocar barbeiro: o dono troca no atendimento aberto mesmo depois do horário; dia, horário e tempo não mudam", async () => {
  const t = montar();
  const r = await t.trocar({ profissionalId: UUIDS.rafael });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(r.body.pedido.profissional, "Rafael");
  assert.equal(r.body.pedido.profissional_id, UUIDS.rafael);
  const p = t.rpcs().pop().corpo.p;
  assert.deepEqual([p.id, p.barbearia_id, p.profissional_id, p.profissional, p.dia, p.horario, p.duracao_min], [UUIDS.pedido, UUIDS.barbearia, UUIDS.rafael, "Rafael", A.daquiA(-1), "18:00", 60], "o mesmo dia e horário, só o barbeiro muda (ontem: o horário já passou)");
  assert.equal(p.permitir_sobreposicao, undefined, "sem o dono confirmar, não sobrepõe");
});

test("trocar barbeiro: só o dono; barbeiro novo da barbearia; encerrado sem realizar não troca", async () => {
  const t = montar();
  let r = await t.trocar({ profissionalId: UUIDS.rafael }, "token-bruno");
  assert.equal(r.statusCode, 403, "o barbeiro não passa o atendimento para outro");
  r = await t.trocar({ profissionalId: UUIDS.bruno });
  assert.equal(r.statusCode, 400, "já é dele");
  r = await t.trocar({ profissionalId: "isso-nao-e-um-id" });
  assert.equal(r.statusCode, 400);
  r = await t.trocar({});
  assert.equal(r.statusCode, 400, "escolha o barbeiro");
  r = await t.trocar({ profissionalId: UUIDS.estranho });
  assert.equal(r.statusCode, 404, "barbeiro que não é desta barbearia (ou não está ativo)");
  assert.equal(t.rpcs().length, 0, "nada foi trocado");
  for (const status of ["recusado", "cancelado", "nao_realizado"]) {
    t.estado.atual = base({ status });
    r = await t.trocar({ profissionalId: UUIDS.rafael });
    assert.equal(r.statusCode, 409, status);
  }
  assert.equal(t.rpcs().length, 0);
});

test("trocar barbeiro: o barbeiro novo com outro cliente no mesmo horário é avisado; o dono pode marcar mesmo assim", async () => {
  const t = montar({ rpc: (c) => (c.p.permitir_sobreposicao ? null : { erro: "conflito", horario: "18:30" }) });
  let r = await t.trocar({ profissionalId: UUIDS.rafael });
  assert.equal(r.statusCode, 409);
  assert.equal(r.body.conflito, true);
  assert.equal(r.body.podeSobrepor, true);
  assert.match(r.body.message, /Rafael já tem outro atendimento nesse horário \(das 18:30\)/);
  assert.equal(t.estado.atual.profissional, "Bruno", "nada mudou");
  r = await t.trocar({ profissionalId: UUIDS.rafael, sobrepor: true });
  assert.equal(r.statusCode, 200, "o dono confirmou: marca mesmo assim");
  assert.equal(t.rpcs().pop().corpo.p.permitir_sobreposicao, true);
});

test("trocar barbeiro: no atendimento já realizado a comissão vai para o barbeiro novo; horário ocupado também avisa", async () => {
  const t = montar({ atual: base({ status: "realizado", comissao_pct: "40.00", forma_pagamento: "pix" }), outros: [{ horario: "19:00:00", duracao_min: 30 }] });
  let r = await t.trocar({ profissionalId: UUIDS.rafael });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const pa = t.patches().pop();
  assert.deepEqual(pa.corpo, { profissional_id: UUIDS.rafael, profissional: "Rafael", comissao_pct: 50 }, "a comissão passa a ser a do Rafael (50%)");
  assert.ok(pa.url.includes("status=eq.realizado") && pa.url.includes(UUIDS.barbearia), "só mexe no realizado desta barbearia");
  assert.equal(t.rpcs().length, 0, "o banco não remarca o que já foi encerrado");
  assert.equal(r.body.pedido.profissional, "Rafael");
  // Encostar não é conflito (19:00 começa quando este termina); sobrepor de verdade é
  t.estado.atual = base({ status: "realizado", comissao_pct: "40.00" });
  t.estado.outros = [{ horario: "18:30:00", duracao_min: 30 }];
  const antes = t.patches().length;
  r = await t.trocar({ profissionalId: UUIDS.rafael });
  assert.equal(r.statusCode, 409);
  assert.match(r.body.message, /Rafael já tem outro atendimento nesse horário \(das 18:30\)/);
  assert.equal(r.body.podeSobrepor, true);
  assert.equal(t.patches().length, antes, "nada gravado");
  r = await t.trocar({ profissionalId: UUIDS.rafael, sobrepor: true });
  assert.equal(r.statusCode, 200);
});

test("trocar barbeiro na tela: botão só para o dono, ao lado do Trocar serviço, valendo depois do horário e no realizado", () => {
  const js = ler("painel-agenda.js");
  assert.ok(js.includes('"Trocar barbeiro"') && js.includes('acao: "barbeiro"') && js.includes("function trocarBarbeiro"), "janela de trocar o barbeiro");
  assert.ok(js.includes('(editavel || p.status === "realizado") && ctx.dono && ctx.equipe && ctx.equipe.length > 1'), "só o dono, com mais de um barbeiro; aberto ou realizado, sem olhar a hora");
  assert.ok(js.includes("A comissão deste atendimento passa para o barbeiro novo.") && js.includes("O horário já passou: use para registrar quem atendeu de verdade."), "a janela explica a comissão e o horário que já passou");
  assert.ok(js.includes("P.sobrepor(e, function () { corpo.sobrepor = true; mandar(); }, erro)"), "horário ocupado: o dono confirma e marca mesmo assim");
  assert.ok(/dono:\s*false/.test(ler("painel-barbeiro.html")), "o painel do barbeiro não é do dono: não mostra o botão");
  assert.ok(ler("lib/pedidos-painel.js").includes('if (soDele) return res.status(403).json({ message: "Só o dono troca o barbeiro do atendimento." })'), "o servidor também barra o barbeiro");
});

test("trocar serviço: também funciona depois que o horário passou (atendimento de ontem ainda sem Realizado)", async () => {
  let atual = base({ servico: "Corte", duracao_min: 40, valor: 40 });
  const chamadas = A.instalarFetch([
    ...A.rotasDeConta(),
    { metodo: "GET", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: () => ({ corpo: [atual] }) },
    { metodo: "PATCH", padrao: /rest[/]v1[/]pedidos[?]id=eq[.]/, resposta: (u, o, corpo) => { atual = { ...atual, ...corpo }; return { corpo: [atual] }; } },
    { padrao: /servicos_precos[?]barbearia_id=eq[.][^&]+&nome=eq[.]Botox&select=nome/, resposta: { corpo: [{ nome: "Botox" }] } },
    { padrao: /servicos_precos[?]barbearia_id=eq[.][^&]+&nome=eq[.]Botox&select=preco/, resposta: { corpo: [{ preco: "55" }] } },
    { padrao: /rest[/]v1[/]rpc[/]remarcar_pedido/, resposta: (u, o, c) => ({ corpo: { pedido: { ...atual, duracao_min: c.p.duracao_min } } }) },
  ]);
  const r = await A.chamar(pedido, { metodo: "POST", corpo: { acao: "servico", id: UUIDS.pedido, servicos: ["Botox"], duracao: 70 }, token: "token-dono" });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(chamadas.filter((c) => c.metodo === "PATCH").pop().corpo, { servico: "Botox", valor: 55 });
  const p = chamadas.filter((c) => c.url.includes("remarcar_pedido")).pop().corpo.p;
  assert.deepEqual([p.dia, p.horario, p.duracao_min], [A.daquiA(-1), "18:00", 70], "o horário que já passou não impede a troca");
});
