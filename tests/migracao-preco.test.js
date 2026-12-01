// Migração do Booksy: quando o preço de um serviço que já existe muda no Booksy, o preço novo passa a valer
// a partir da coleta que percebeu a mudança. Nada é mexido nos agendamentos que já existem.
const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("./ajuda");
const migracao = require("../lib/migracao");

const BARB = A.UUIDS.barbearia;

function rotas(existentes) {
  return [
    { padrao: /\/rest\/v1\/barbearias\?id=eq\./, resposta: { corpo: [{ id: BARB, slug: "dom-manolo" }] } },
    { metodo: "GET", padrao: /\/rest\/v1\/servicos_precos\?barbearia_id=eq\./, resposta: { corpo: existentes } },
    { metodo: "PATCH", padrao: /\/rest\/v1\/servicos_precos\?id=eq\./, resposta: { status: 204 } },
    { metodo: "POST", padrao: /\/rest\/v1\/servicos_precos/, resposta: { status: 201 } },
  ];
}

async function importarSemRuido(dados) {
  const antes = console.error;
  console.error = () => {}; // as outras etapas não têm banco falso aqui e registram erro; não importa para este teste
  try { return await migracao.importar(BARB, dados); } finally { console.error = antes; }
}

test("migração: preço que mudou no Booksy é atualizado; igual, sem preço ou sem cadastro não mexe", async () => {
  const chamadas = A.instalarFetch(rotas([
    { id: "s1", nome: "Corte degradê", preco: 40 },
    { id: "s2", nome: "Barba", preco: 30 },
    { id: "s3", nome: "Sobrancelha", preco: 15 },
  ]));
  const r = await importarSemRuido({
    servicos: [
      { id: 1, nome: "corte degrade", preco: 45, duracao: 30 }, // mudou (nome com outra grafia)
      { id: 2, nome: "Barba", preco: 30, duracao: 20 }, // igual
      { id: 3, nome: "Sobrancelha", preco: null, duracao: 10 }, // sem preço no Booksy: não zera
      { id: 4, nome: "Pezinho", preco: 10, duracao: 10 }, // novo
    ],
  });
  assert.equal(r.servicos.existentes, 3);
  assert.equal(r.servicos.novos, 1);
  assert.equal(r.servicos.atualizados, 1);
  assert.deepEqual(r.servicos.mudancasDePreco, [{ nome: "Corte degradê", de: 40, para: 45 }]);
  const patches = chamadas.filter((c) => c.metodo === "PATCH" && c.url.includes("/rest/v1/servicos_precos"));
  assert.equal(patches.length, 1);
  assert.match(patches[0].url, /id=eq\.s1&barbearia_id=eq\./);
  assert.deepEqual(patches[0].corpo, { preco: 45 }, "só o preço muda");
  assert.equal(chamadas.filter((c) => c.url.includes("/rest/v1/pedidos") && c.metodo !== "GET").length, 0, "agendamentos existentes não são tocados");
});

test("migração: sem mudança de preço, o resumo continua igual ao de antes", async () => {
  const chamadas = A.instalarFetch(rotas([{ id: "s1", nome: "Barba", preco: 30 }]));
  const r = await importarSemRuido({ servicos: [{ id: 2, nome: "Barba", preco: 30 }] });
  assert.deepEqual(r.servicos, { novos: 0, existentes: 1, semPreco: 0 });
  assert.equal(chamadas.filter((c) => c.metodo === "PATCH").length, 0);
});
