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
