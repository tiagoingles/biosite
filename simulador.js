/* global module */
// Simulador de prótese na câmera. Roda só no celular do cliente (nada sai do aparelho).
// Sprint 0: só a conta de encaixe. O restante (câmera, desenho, modelos) entra nas próximas sprints.
(function (raiz) {
  "use strict";

  // Pontos da malha do rosto do MediaPipe Face Landmarker (478 pontos).
  const PONTOS = { testa: 10, esquerda: 234, direita: 454, queixo: 152 };

  // Conta pura: a partir dos pontos do rosto (coordenadas de 0 a 1, como o MediaPipe devolve)
  // e do tamanho do vídeo em pixels, diz onde desenhar a imagem da prótese.
  // modelo: { proporcao (altura/largura da imagem), ancoraY (0 a 1, altura da imagem onde fica a linha do cabelo),
  //           escala (largura da imagem / largura do rosto) }
  // ajustes (opcionais, do cliente): { tamanho (1 = normal), subir (fração da largura do rosto), giro (graus) }
  // Devolve { cx, cy, w, h, angulo } (centro e tamanho em pixels, ângulo em radianos) ou null se faltar ponto.
  function calcularEncaixe(pontos, largura, altura, modelo, ajustes) {
    if (!pontos || !(largura > 0) || !(altura > 0) || !modelo) return null;
    const t = pontos[PONTOS.testa], e = pontos[PONTOS.esquerda], d = pontos[PONTOS.direita];
    if (!t || !e || !d) return null;
    const aj = ajustes || {};
    const ex = e.x * largura, ey = e.y * altura, dx = d.x * largura, dy = d.y * altura;
    const larguraRosto = Math.hypot(dx - ex, dy - ey);
    if (!(larguraRosto > 0)) return null;
    const angulo = Math.atan2(dy - ey, dx - ex) + ((aj.giro || 0) * Math.PI) / 180;
    // "Para cima" da cabeça na tela, já girado junto com o rosto.
    const cima = { x: Math.sin(angulo), y: -Math.cos(angulo) };
    const w = larguraRosto * modelo.escala * (aj.tamanho || 1);
    const h = w * modelo.proporcao;
    const ancoraX = t.x * largura + cima.x * larguraRosto * (aj.subir || 0);
    const ancoraY = t.y * altura + cima.y * larguraRosto * (aj.subir || 0);
    // O centro da imagem fica acima do ponto de ancoragem, na distância entre a linha do cabelo e o meio da imagem.
    const recuo = (modelo.ancoraY - 0.5) * h;
    return { cx: ancoraX + cima.x * recuo, cy: ancoraY + cima.y * recuo, w: w, h: h, angulo: angulo };
  }

  const api = { PONTOS: PONTOS, calcularEncaixe: calcularEncaixe };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else raiz.Simulador = api;
})(typeof window !== "undefined" ? window : this);
