// Simulador de prótese na câmera (Sprint 0): a conta de posição, escala e giro a partir dos pontos do rosto.
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../simulador");

const MODELO = { proporcao: 0.5, ancoraY: 0.8, escala: 1.2 };

function rosto(extra) {
  const p = [];
  p[S.PONTOS.testa] = { x: 0.5, y: 0.3 };
  p[S.PONTOS.esquerda] = { x: 0.4, y: 0.5 };
  p[S.PONTOS.direita] = { x: 0.6, y: 0.5 };
  return Object.assign(p, extra || {});
}
const perto = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, a + " != " + b);

test("rosto reto: sem giro, largura 1,2 vezes a do rosto e centro acima da testa", () => {
  const r = S.calcularEncaixe(rosto(), 1000, 1000, MODELO);
  perto(r.angulo, 0);
  perto(r.w, 200 * 1.2);
  perto(r.h, 240 * 0.5);
  perto(r.cx, 500);
  // linha do cabelo em y=300; o centro fica (0,8-0,5)*120 = 36 px acima
  perto(r.cy, 300 - 36);
});

test("o tamanho do vídeo entra na conta (pixels, não frações)", () => {
  const r = S.calcularEncaixe(rosto(), 640, 480, MODELO);
  perto(r.w, 0.2 * 640 * 1.2);
  perto(r.cx, 320);
});

test("cabeça inclinada: o ângulo acompanha a linha entre as têmporas e o centro gira junto", () => {
  const p = rosto();
  p[S.PONTOS.esquerda] = { x: 0.4, y: 0.45 };
  p[S.PONTOS.direita] = { x: 0.6, y: 0.55 };
  const r = S.calcularEncaixe(p, 1000, 1000, MODELO);
  perto(r.angulo, Math.atan2(100, 200));
  // "para cima" girado: o centro sai para a direita (x maior) quando a cabeça tomba para a direita
  assert.ok(r.cx > 500);
});

test("ajustes do cliente: tamanho, subir e giro", () => {
  const base = S.calcularEncaixe(rosto(), 1000, 1000, MODELO);
  const maior = S.calcularEncaixe(rosto(), 1000, 1000, MODELO, { tamanho: 1.5 });
  perto(maior.w, base.w * 1.5);
  const alto = S.calcularEncaixe(rosto(), 1000, 1000, MODELO, { subir: 0.1 });
  perto(alto.cy, base.cy - 20);
  const gira = S.calcularEncaixe(rosto(), 1000, 1000, MODELO, { giro: 90 });
  perto(gira.angulo, Math.PI / 2);
});

test("sem rosto, sem ponto ou sem tamanho: devolve null", () => {
  assert.equal(S.calcularEncaixe(null, 1000, 1000, MODELO), null);
  assert.equal(S.calcularEncaixe([], 1000, 1000, MODELO), null);
  assert.equal(S.calcularEncaixe(rosto(), 0, 1000, MODELO), null);
  assert.equal(S.calcularEncaixe(rosto(), 1000, 1000, null), null);
  const colado = rosto();
  colado[S.PONTOS.direita] = colado[S.PONTOS.esquerda];
  assert.equal(S.calcularEncaixe(colado, 1000, 1000, MODELO), null);
});

test("modelos: 4 códigos únicos, cada um com imagem existente e valores de encaixe válidos", () => {
  const fs = require("fs");
  const path = require("path");
  const codigos = S.MODELOS.map((m) => m.codigo);
  assert.deepEqual(codigos, ["natural", "volume", "entradas", "topo"]);
  assert.equal(new Set(codigos).size, codigos.length);
  for (const m of S.MODELOS) {
    assert.match(m.codigo, /^[a-z]+$/);
    assert.ok(fs.existsSync(path.join(__dirname, "..", m.arquivo)), "falta a imagem " + m.arquivo);
    assert.ok(m.proporcao > 0 && m.escala > 0 && m.ancoraY > 0 && m.ancoraY < 1);
  }
  assert.equal(S.modeloPorCodigo("volume").nome, "Volume");
  assert.equal(S.modeloPorCodigo("inexistente"), null);
});

test("navegador de aplicativo (Instagram, WhatsApp...) é reconhecido; Chrome e Safari não", () => {
  assert.equal(S.navegadorDeApp("Mozilla/5.0 (iPhone) AppleWebKit Instagram 300.0"), true);
  assert.equal(S.navegadorDeApp("Mozilla/5.0 (Linux; Android 14) [FBAN/FB4A;FBAV/450.0]"), true);
  assert.equal(S.navegadorDeApp("Mozilla/5.0 (Linux; Android 14) WhatsApp/2.24"), true);
  assert.equal(S.navegadorDeApp("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1"), false);
  assert.equal(S.navegadorDeApp("Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36"), false);
  assert.equal(S.navegadorDeApp(""), false);
});

test("mensagens de erro em português simples e o aviso de realismo", () => {
  assert.match(S.mensagemErro("sem-camera-api", true), /Chrome ou no Safari/);
  assert.match(S.mensagemErro("sem-camera-api", false), /galeria/);
  assert.match(S.mensagemErro("NotAllowedError"), /bloqueada/);
  assert.match(S.mensagemErro("NotFoundError"), /Não encontrei uma câmera/);
  assert.match(S.mensagemErro("rastreio"), /internet/);
  assert.match(S.mensagemErro("qualquer"), /Tente de novo/);
  assert.match(S.AVISO, /ilustrativa em 2D/);
});

test("o arquivo do simulador não usa chave de IA e só baixa a biblioteca ao abrir", () => {
  const fs = require("fs");
  const txt = fs.readFileSync(require("path").join(__dirname, "..", "simulador.js"), "utf8");
  assert.ok(!/SIMULADOR_CHAVE/.test(txt));
  assert.ok(/import\(BASE_MEDIAPIPE/.test(txt), "a biblioteca é carregada sob demanda");
  assert.ok(/VERSAO_MEDIAPIPE = "\d+\.\d+\.\d+"/.test(txt), "versão fixa");
});

// ---- Site (gerador), agendamento e painel ----
const fs2 = require("fs");
const path2 = require("path");
const G = require("../lib/gerador");
const { extrairConfig } = require("../lib/servidor");
const lerArq = (a) => fs2.readFileSync(path2.join(__dirname, "..", a), "utf8").replace(/\r\n/g, "\n");

test("gerador: o botão 'Experimentar na câmera' só aparece com simulador ligado e serviço de prótese", () => {
  const cfg = extrairConfig(lerArq("barbearia-modelo.html"));
  const ligado = G.bioHTML({ ...cfg, simulador: true }, (u) => u);
  assert.match(ligado, /id="simBtn"[^>]*>Experimentar na câmera</);
  assert.match(ligado, /\/simulador\.js/);
  assert.ok(!/<script[^>]*src="\/simulador\.js"/.test(ligado), "o simulador só é baixado no toque do botão");
  assert.match(ligado, /corpo\.protese_modelo=window\.__proteseModelo/, "o modelo vai junto com o pedido");
  const desligado = G.bioHTML({ ...cfg, simulador: false }, (u) => u);
  assert.ok(!desligado.includes("simBtn") && !desligado.includes("Experimentar na câmera"));
});

test("sites: só a Barbearia Modelo está com o simulador ligado", () => {
  for (const s of ["barbearia-modelo", "barbearia-exemplo", "dom-manolo-barbearia", "gw-barbearia", "jm-barbearia"]) {
    const html = lerArq(s + ".html");
    assert.equal(html.includes('id="simBtn"'), s === "barbearia-modelo", s);
    assert.equal(G.bioHTML(extrairConfig(html), (u) => u).replace(/\r\n/g, "\n"), html, s + " igual ao gerador atual");
  }
});

test("painel: o modelo escolhido aparece no cartão do pedido e na ficha de prótese; migração só acrescenta", () => {
  assert.match(lerArq("painel-agenda.js"), /Modelo de prótese escolhido na câmera/);
  assert.match(lerArq("painel-protese.js"), /modelo_camera/);
  assert.match(lerArq("lib/pedidos-painel.js"), /para_nome,protese_modelo"/);
  const sql = lerArq("supabase/fase40-protese-modelo.sql");
  assert.match(sql, /add column if not exists protese_modelo text/);
  assert.ok(!/drop |delete |truncate /i.test(sql), "migração só acrescenta");
});

test("vercel.json deixa o próprio site pedir a câmera (sem isso o navegador nem mostra o pedido de permissão)", () => {
  const v = JSON.parse(lerArq("vercel.json"));
  const pol = v.headers.flatMap((h) => h.headers).find((h) => h.key === "Permissions-Policy").value;
  assert.match(pol, /camera=\(self\)/);
  assert.match(pol, /microphone=\(\)/, "microfone continua bloqueado");
});

test("rastreio do rosto roda com arquivos do próprio site (a política de segurança não aceita scripts de fora)", () => {
  const fs3 = require("fs");
  const txt = lerArq("simulador.js");
  assert.ok(!/https?:\/\//.test(txt.replace(/\/\/.*$/gm, "")), "simulador.js não chama endereço de fora");
  for (const a of ["vision_bundle.mjs", "face_landmarker.task", "wasm/vision_wasm_internal.js", "wasm/vision_wasm_internal.wasm"]) {
    assert.ok(fs3.existsSync(path2.join(__dirname, "..", "mediapipe", a)), "falta mediapipe/" + a);
  }
  const csp = JSON.parse(lerArq("vercel.json")).headers.flatMap((h) => h.headers).find((h) => h.key === "Content-Security-Policy" && /script-src/.test(h.value)).value;
  assert.match(csp, /script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval';/);
  assert.ok(!/jsdelivr|googleapis\.com\/mediapipe/.test(csp), "sem terceiros na política");
});

test("guia de posição: só considera o rosto no lugar quando tem o tamanho e o centro do desenho", () => {
  const p = (largura, cx, topoY, queixoY) => {
    const a = [];
    a[S.PONTOS.testa] = { x: cx, y: topoY };
    a[S.PONTOS.queixo] = { x: cx, y: queixoY };
    a[S.PONTOS.esquerda] = { x: cx - largura / 2, y: (topoY + queixoY) / 2 };
    a[S.PONTOS.direita] = { x: cx + largura / 2, y: (topoY + queixoY) / 2 };
    return a;
  };
  assert.equal(S.rostoNoGuia(p(0.48, 0.5, 0.28, 0.64)), true, "no lugar");
  assert.equal(S.rostoNoGuia(p(0.2, 0.5, 0.28, 0.64)), false, "longe demais");
  assert.equal(S.rostoNoGuia(p(0.8, 0.5, 0.28, 0.64)), false, "perto demais");
  assert.equal(S.rostoNoGuia(p(0.48, 0.8, 0.28, 0.64)), false, "de lado");
  assert.equal(S.rostoNoGuia(p(0.48, 0.5, 0.6, 0.95)), false, "muito embaixo");
  assert.equal(S.rostoNoGuia(null), false);
  assert.equal(S.rostoNoGuia([]), false);
});

test("tela do simulador: vídeo limitado a 58% da altura, guia de posição e botões fixos no pé", () => {
  const txt = lerArq("simulador.js");
  assert.match(txt, /max-height:58vh/);
  assert.match(txt, /Encaixe o rosto no desenho/);
  assert.match(txt, /position:sticky;bottom:0/);
});
