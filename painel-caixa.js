// Aba Caixa do painel do dono (lib/caixa.js, fase 35; pedido do Manolo, Dom Manolo).
// Abre o dia com o troco da gaveta, registra retiradas (despesa, vale de barbeiro, retirada do dono, guardar)
// e reforços, e fecha contando a gaveta: mostra se bateu e pergunta quanto fica de troco para o próximo dia.
// O Financeiro usa esses registros: despesa sai do lucro, vale aparece na comissão, sobra ou falta entra no lucro.
// Também mostra o resultado do dia (de onde veio cada receita, cada custo e o lucro) e o dia a dia do mês com faturamento,
// custo e lucro de cada dia (pedido do Tiago, 03/12). Com o caixa aberto, o dono também ajusta o valor e a forma que o cliente
// pagou em cada atendimento, registra uma venda de produto esquecida e ajusta ou desfaz uma venda (fase 49), e registra um
// atendimento que ficou de fora da agenda, já perguntando como o cliente pagou.
// Comissões do dia (pedido do Tiago, 03/12): quanto cada barbeiro fez de comissão no dia, quanto já foi pago a ele pela gaveta e
// quanto falta; "Pagar" abre a retirada "Pagar barbeiro" já preenchida. Semana, mês ou outro período ficam no Financeiro.
(function () {
  "use strict";
  var P = window.Painel, h = P.h;
  var raiz = null, el = {}, dados = null, base = null;
  var dia = null; // null = hoje; outro dia = caixa que ficou aberto ou um fechamento antigo
  var mes = null; // mês do "Dia a dia" (AAAA-MM); null = o mês do dia aberto
  // O painel passa o contexto da agenda (serviços, equipe): com ele, os atendimentos sem Realizado se resolvem aqui
  function configurar(op) { base = (op && op.ctx) || null; }
  // Contexto das janelas da agenda aberto a partir do caixa: depois de qualquer mudança, o caixa também recarrega
  function contextoDaAgenda() {
    var c = base || {};
    return Object.assign({}, c, { recarregar: function () { if (c.recarregar) c.recarregar(); carregar(); } });
  }
  // Para onde foi o dinheiro da retirada: [nome, explicação, exemplo de descrição]
  var CATEGORIAS = {
    despesa: ["Pagar uma despesa", "Café, limpeza, uma conta… Entra como gasto no Financeiro.", "Ex.: café e açúcar"],
    vale: ["Pagar barbeiro", "Comissão ou vale (adiantamento). Desconta do que ele tem a receber.", "Ex.: comissão de hoje"],
    dono: ["Retirada do dono", "Dinheiro que você tira para você. Não conta como gasto.", "Ex.: retirada do dia"],
    guardar: ["Guardar ou depositar", "Levar para o cofre ou para o banco. Só sai da gaveta.", "Ex.: depósito no banco"],
  };
  var NA_CONTA = { despesa: "Despesas pagas", vale: "Pago a barbeiros", dono: "Retiradas do dono", guardar: "Guardado ou depositado" };
  var NO_REGISTRO = { despesa: "Despesa", vale: "Pago ao barbeiro", dono: "Retirada do dono", guardar: "Guardado ou depositado" };

  function api(corpo) {
    if (corpo) return P.api("/api/equipe?area=caixa", { corpo: Object.assign({ dia: dia || undefined }, corpo) });
    return P.api("/api/equipe?area=caixa" + (dia ? "&dia=" + dia : "") + (mes ? "&mes=" + mes : ""));
  }
  function r2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  // "1.234,56", "100" ou "100,5" -> número; vazio -> null; inválido -> NaN (a mesma regra do servidor)
  function numero(v) {
    var t = String(v == null ? "" : v).trim();
    if (!t) return null;
    t = t.replace(/[^\d,.]/g, "");
    if (!t) return NaN;
    if (t.indexOf(",") > -1) t = t.replace(/\./g, "").replace(",", ".");
    var n = Number(t);
    return isFinite(n) && n >= 0 && n <= 1e6 ? r2(n) : NaN;
  }
  function valorBr(n) { return Number(n || 0).toFixed(2).replace(".", ","); }
  function hora(iso) { return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }); }
  function diaBr(iso) { return new Date(iso).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }); }
  function textoDiferenca(dif) { return dif === 0 ? "bateu certinho" : dif > 0 ? "sobrou " + P.brl(dif) : "faltou " + P.brl(-dif); }
  // Reabrir o caixa (pedido do Tiago, 04/12): o servidor guarda a contagem desfeita em resumo.anterior (caixa reaberto ou
  // reaberto e fechado de novo); a tela mostra, para ninguém perder de vista o que tinha sido contado
  function contagemAnterior(c) { return (c && c.resumo && c.resumo.anterior) || null; }
  function textoContagemAnterior(a) {
    return "Na contagem anterior foram contados " + P.brl(a.contado) + (a.esperado != null ? " (o sistema esperava " + P.brl(a.esperado) + ")" : "") +
      (a.fica_troco != null ? " e ficaram " + P.brl(a.fica_troco) + " de troco" : "") + ".";
  }
  function seloDiferenca(dif) {
    return h("span", { class: "selo " + (dif === 0 ? "selo-ok" : dif > 0 ? "selo-info" : "selo-alerta"), texto: dif === 0 ? "Bateu" : dif > 0 ? "Sobrou " + P.brl(dif) : "Faltou " + P.brl(-dif) });
  }
  function campoValor(rotulo, valor) {
    var input = h("input", { inputmode: "decimal", maxlength: "12", placeholder: "Ex.: 100,00", value: valor || "" });
    return { input: input, label: h("label", { class: "campo" }, [h("span", { texto: rotulo }), input]) };
  }
  function campoTexto(rotulo, exemplo, max) {
    var input = h("input", { maxlength: String(max || 80), placeholder: exemplo || "" });
    return { input: input, label: h("label", { class: "campo" }, [h("span", { texto: rotulo }), input]) };
  }
  function linha(rotulo, valor, classe) { return h("div", { class: "cx-linha" + (classe ? " " + classe : "") }, [h("span", { texto: rotulo }), h("b", { texto: P.brl(valor) })]); }
  function faixa(tipo, texto, rotulo, acao) {
    return h("div", { class: "aviso-faixa " + tipo }, [h("span", { texto: texto }), rotulo ? h("button", { type: "button", class: "botao p", texto: rotulo, onclick: acao }) : null]);
  }
  function kpi(rotulo, valor, sub) { return h("div", { class: "kpi" }, [h("span", { texto: rotulo }), h("b", { texto: valor }), h("small", { texto: sub })]); }
  function enviar(corpo, aviso) {
    return api(corpo).then(function (x) {
      P.toast(typeof aviso === "function" ? aviso(x) : aviso, "ok");
      return carregar();
    }).catch(function (e) { P.toast(e.message, "erro"); });
  }

  function montar(alvo) {
    raiz = alvo;
    el.avisos = h("div", { class: "larga cx-avisos" });
    el.kpis = h("div", { class: "kpis larga" }, [h("div", { class: "esqueleto" }), h("div", { class: "esqueleto" }), h("div", { class: "esqueleto" }), h("div", { class: "esqueleto" })]);
    el.principal = h("section", { class: "cartao" }, h("div", { class: "esqueleto" }));
    el.movs = h("section", { class: "cartao", hidden: true });
    el.conta = h("section", { class: "cartao", hidden: true });
    el.entradas = h("section", { class: "cartao", hidden: true });
    el.vendas = h("section", { class: "cartao", hidden: true });
    el.hist = h("section", { class: "cartao", hidden: true });
    el.resultado = h("section", { class: "cartao", hidden: true });
    el.dias = h("section", { class: "cartao", hidden: true });
    el.comissoes = h("section", { class: "cartao", hidden: true });
    P.trocar(raiz, [el.avisos, el.kpis, h("div", { class: "coluna" }, [el.principal, el.comissoes, el.resultado, el.movs]), h("div", { class: "coluna" }, [el.conta, el.entradas, el.vendas, el.dias, el.hist])]);
  }

  function carregar() {
    if (!raiz) return Promise.resolve();
    return api().then(function (j) { dados = j; desenhar(); }).catch(function (e) { P.trocar(el.principal, P.vazio("⚠️", e.message)); });
  }

  function desenhar() {
    var j = dados, c = j.caixa, ehHoje = j.dia === j.hoje;
    // Caixa fechado: os números do momento do fechamento; aberto (ou sem caixa): a conta ao vivo
    var r = c && c.fechado_em && c.resumo ? c.resumo : j;
    desenharAvisos(j, c, ehHoje);
    P.trocar(el.kpis, [
      kpi(ehHoje ? "Entrou hoje" : "Entrou em " + P.dataBr(j.dia), P.brl(r.total), "atendimentos e produtos"),
      kpi("Dinheiro", P.brl(r.entradas.dinheiro), "vai para a gaveta"),
      kpi("Pix", P.brl(r.entradas.pix), "direto na conta"),
      kpi("Cartão", P.brl(r2(r.entradas.debito + r.entradas.credito + (r.entradas.parcelado || 0))), "débito e crédito"),
    ]);
    if (!c) desenharSemCaixa(j, ehHoje);
    else if (c.fechado_em) desenharFechado(j, c, ehHoje);
    else desenharAberto(j, c);
    desenharConta(c, r);
    desenharEntradas(j, c);
    desenharVendas(j, c);
    desenharMovimentos(j, c);
    desenharComissoes(j, c, ehHoje);
    desenharResultado(j);
    desenharDias(j);
    desenharHistorico(j);
  }

  function desenharAvisos(j, c, ehHoje) {
    var lista = [];
    if (!ehHoje) lista.push(faixa("info", "Você está vendo o caixa de " + P.diaCurto(j.dia) + ".", "Voltar para hoje", function () { dia = null; mes = null; carregar(); }));
    if (j.abertoAntes && j.abertoAntes !== j.dia) {
      var texto = j.abertoAntesReaberto ? "O caixa de " + P.diaCurto(j.abertoAntes) + " foi reaberto. Ajuste o que precisar e feche de novo."
        : j.abertoAntesDepois ? "O caixa de " + P.diaCurto(j.abertoAntes) + " está aberto. Registre o que faltou e feche com a contagem."
        : "O caixa de " + P.diaCurto(j.abertoAntes) + " ficou aberto. Conte a gaveta e feche.";
      lista.push(faixa("alerta", texto, "Ver e fechar", function () { dia = j.abertoAntes; mes = null; carregar(); }));
    }
    if (c && !c.fechado_em && j.semRealizado && j.semRealizado.length) lista.push(cartaoSemRealizado(j));
    P.trocar(el.avisos, lista);
  }

  // Atendimentos marcados do dia que ainda não viraram Realizado (pedidos da Dom Manolo, 02/12, e do Tiago, 15/12: atendimento
  // marcado conta como Realizado). Os que já aconteceram viram Realizado sozinhos ao fechar o caixa, ou já no botão de cima; a
  // equipe só toca em Não realizado nos que não foram. Cada um tem também Realizado (pergunta como pagou) e Abrir o atendimento.
  function cartaoSemRealizado(j) {
    var lista = j.semRealizado;
    var aContar = j.aContar || 0;
    var titulo = lista.length === 1 ? "1 atendimento marcado" : lista.length + " atendimentos marcados";
    var linhas = lista.map(function (p) {
      var realizar = h("button", { type: "button", class: "botao p", texto: "Realizado" });
      realizar.onclick = function () { P.realizado(p, contextoDaAgenda(), realizar); };
      var nao = h("button", { type: "button", class: "botao p", texto: "Não realizado" });
      nao.onclick = function () { P.naoRealizado(p, contextoDaAgenda()); };
      var abrir = h("button", { type: "button", class: "botao p", texto: "Abrir" });
      abrir.onclick = function () { abrirAtendimento(p, abrir); };
      return h("div", { class: "cx-pend" }, [
        h("div", { class: "cx-pend-topo" }, [h("b", { texto: p.horario + " · " + (p.profissional || "sem barbeiro") }), h("span", { class: "valor", texto: p.valor == null ? "sem preço" : P.brl(p.valor) })]),
        h("small", { texto: [p.cliente, p.servico].filter(Boolean).join(" · ") + (p.conta === false ? " · ainda não aconteceu" : "") }),
        h("div", { class: "cx-pend-acoes" }, [nao, realizar, abrir]),
      ]);
    });
    var contar = null;
    if (aContar) {
      contar = h("button", { type: "button", class: "botao principal g cheio" }, [P.icone("check"), aContar === 1 ? "Contar como Realizado" : "Contar todos como Realizado"]);
      contar.onclick = function () { contarMarcados(contar); };
    }
    var nota = aContar
      ? "Atendimento marcado conta como Realizado: ao fechar o caixa, " + (aContar === lista.length ? (aContar === 1 ? "este entra" : "todos entram") : aContar + " destes entram") + " na conta sozinhos. Toque em Não realizado só no que não aconteceu."
        + (aContar < lista.length ? " O que ainda não chegou na hora fica de fora." : "")
      : "Estes ainda não chegaram na hora marcada: ficam de fora da conta. Se não vão acontecer, toque em Não realizado.";
    return h("section", { class: "cartao cx-pendentes" }, [
      h("h2", { texto: titulo + " (" + P.diaCurto(j.dia) + ")" }),
      h("p", { class: "nota p", texto: nota }),
      contar,
      h("div", { class: "lista" }, linhas),
    ]);
  }

  // "Contar todos como Realizado": o marcado que já aconteceu entra na conta agora, para ver o resultado e ajustar a forma de
  // pagamento antes de fechar (fechar o caixa faz o mesmo, se ninguém tocar)
  function contarMarcados(botao) {
    P.acao(botao, api({ acao: "realizar-marcados" }).then(function (x) {
      var n = x.realizados || 0;
      var aviso = x.semPreco ? " " + (x.semPreco === 1 ? "1 ficou sem preço" : x.semPreco + " ficaram sem preço") + ": toque em Ajustar para informar o valor." : "";
      P.toast((n === 1 ? "1 atendimento contado como Realizado." : n + " atendimentos contados como Realizado.") + aviso, "ok");
      return carregar();
    }).catch(function (e) { P.toast(e.message, "erro"); carregar(); }));
  }

  // Abrir o atendimento: a janela do atendimento (remarcar, trocar serviço, valor, cancelar...), sem sair do caixa
  function abrirAtendimento(p, botao) {
    P.acao(botao, P.api("/api/pedido?dia=" + p.dia).then(function (r) {
      var achado = (r.pedidos || []).filter(function (x) { return x.id === p.id; })[0];
      if (!achado) { P.toast("Este atendimento mudou. A tela foi atualizada.", "erro"); return carregar(); }
      window.Quadro.abrirDetalhes(achado, contextoDaAgenda());
    }).catch(function (e) { P.toast(e.message, "erro"); }));
  }

  // Como cada atendimento foi pago: enquanto o caixa está aberto, dá para corrigir a forma (marcou Pix e foi dinheiro) e o
  // valor que o cliente de fato pagou, e registrar um atendimento que ficou de fora da agenda (pedidos do Tiago, 03/12). Com o
  // caixa fechado o cartão não aparece: o fechamento guarda a foto do dia (reabra o caixa para corrigir).
  function desenharEntradas(j, c) {
    el.entradas.hidden = !c || !!c.fechado_em;
    if (el.entradas.hidden) return;
    var lista = j.realizados || [];
    var novo = h("button", { type: "button", class: "botao p principal" }, [P.icone("mais_um"), "Registrar atendimento"]);
    novo.onclick = function () { registrarAtendimento(j); };
    P.trocar(el.entradas, [
      h("div", { class: "cartao-topo" }, [h("h2", { texto: "Como cada atendimento foi pago" }), novo]),
      h("p", { class: "nota p", texto: lista.length
        ? "Todo atendimento marcado conta como Realizado. Algum não aconteceu? Toque em Não realizado. O cliente pagou outro valor ou marcou a forma errada? Toque em Ajustar. O dinheiro esperado na gaveta acompanha. Algum ficou de fora da agenda? Toque em Registrar atendimento."
          + (lista.some(function (p) { return !p.forma_pagamento; }) ? " Sem forma quer dizer que ainda ninguém disse como o cliente pagou: esse valor não entra na conta da gaveta." : "")
        : "Nenhum atendimento com Realizado " + (j.dia === j.hoje ? "hoje" : "neste dia") + " ainda. Algum ficou de fora da agenda? Toque em Registrar atendimento." }),
      lista.length ? h("div", { class: "lista" }, lista.map(function (p) {
        var mudar = h("button", { type: "button", class: "botao mini", texto: "Ajustar", "aria-label": "Ajustar o pagamento de " + (p.cliente || "Cliente") + " às " + p.horario });
        mudar.onclick = function () { ajustarAtendimento(p, mudar); };
        // A exceção (pedido do Tiago, 15/12): o marcado já conta como Realizado; este botão tira da conta o que não aconteceu
        var nao = h("button", { type: "button", class: "botao mini perigo cx-nao", texto: "Não realizado", "aria-label": "Marcar como não realizado: " + (p.cliente || "Cliente") + " às " + p.horario });
        nao.onclick = function () { P.naoRealizado(p, contextoDaAgenda()); };
        // Duas linhas: em cima a hora, quem e o quê e como pagou (o nome ganha espaço); embaixo as duas ações do ajuste do caixa
        return h("div", { class: "cx-mov cx-com-nao" }, [
          h("div", { class: "cx-mov-linha" }, [
            h("span", { class: "hora", texto: p.horario }),
            h("div", { class: "cresce" }, [h("b", { texto: p.cliente || "Cliente" }), h("small", { texto: [p.profissional, p.servico].filter(Boolean).join(" · ") })]),
            h("span", { class: "cx-forma" }, [h("b", { texto: p.forma_pagamento ? P.formaNome(p.forma_pagamento) : "Sem forma" }), h("small", { texto: (p.valor == null ? "sem preço" : P.brl(p.valor)) + (Number(p.gorjeta) ? " + gorjeta " + P.brl(p.gorjeta) : "") })]),
          ]),
          h("div", { class: "cx-mov-acoes" }, [nao, mudar]),
        ]);
      })) : null,
      naoRealizadosDoDia(j),
    ]);
  }

  // Os marcados como Não realizado neste dia (pedido do Tiago, 15/12): saíram da conta do caixa e do Financeiro. Marcou o errado?
  // "Voltar para Realizado" desfaz (a forma de pagamento volta em branco, o Ajustar muda depois). Só com o caixa aberto, como o
  // resto do cartão: com o caixa fechado o fechamento guarda a foto do dia, e o servidor pede para reabrir.
  function naoRealizadosDoDia(j) {
    var lista = j.naoRealizados || [];
    if (!lista.length) return null;
    return h("div", { class: "cx-nao-lista" }, [
      h("span", { class: "cx-sub", texto: "Não realizados (" + lista.length + ")" }),
      h("p", { class: "nota p", texto: "Estes saíram da conta do caixa e do Financeiro. Marcou um sem querer? Toque em Voltar para Realizado." }),
      h("div", { class: "lista" }, lista.map(function (p) {
        var voltar = h("button", { type: "button", class: "botao mini", texto: "Voltar para Realizado", "aria-label": "Voltar para Realizado: " + (p.cliente || "Cliente") + " às " + p.horario });
        voltar.onclick = function () { P.voltarParaRealizado(p, contextoDaAgenda(), voltar); };
        return h("div", { class: "cx-mov cx-com-nao" }, [
          h("div", { class: "cx-mov-linha" }, [
            h("span", { class: "hora", texto: p.horario }),
            h("div", { class: "cresce" }, [h("b", { texto: p.cliente || "Cliente" }), h("small", { texto: [p.profissional, p.servico].filter(Boolean).join(" · ") })]),
            h("span", { class: "cx-forma" }, [h("b", { texto: p.motivo === "reagendado" ? "Reagendado" : "Não apareceu" }), h("small", { texto: p.valor == null ? "sem preço" : P.brl(p.valor) })]),
          ]),
          h("div", { class: "cx-mov-acoes" }, [voltar]),
        ]);
      })),
    ]);
  }

  // Atendimento que ficou de fora da agenda (pedido do Tiago, 03/12): a janela do Encaixe, já no dia do caixa. Gravou, pergunta
  // como o cliente pagou (o mesmo Realizado da agenda), um serviço depois do outro; o valor entra na conta do caixa. Desistiu da
  // pergunta: o atendimento fica na lista "sem Realizado" do alto, para resolver ali.
  function registrarAtendimento(j) {
    var ctx = contextoDaAgenda();
    P.atendimentoDeFora(ctx, { dia: j.dia, aoRegistrar: function (res, itens) { perguntarComoPagou(res, itens || [], ctx); } });
  }
  function perguntarComoPagou(res, itens, ctx) {
    var pedido = (res && res.pedido) || null;
    var ids = res && res.ids ? res.ids : pedido ? [pedido.id] : [];
    return ids.reduce(function (antes, id, i) {
      return antes.then(function () {
        // O primeiro vem inteiro do servidor; os outros, com o serviço da linha (o valor de sempre vem do preço cadastrado)
        var p = pedido && pedido.id === id ? pedido : { id: id, servico: itens[i] ? itens[i].servico : "", valor: null };
        return P.realizado(p, ctx);
      });
    }, Promise.resolve());
  }

  // A mesma janela do Realizado: o valor cobrado (toca em "Mudar valor" se o cliente pagou outro) e a forma (o toque na forma salva)
  function ajustarAtendimento(p, botao) {
    var detalhe = [p.cliente, p.servico].filter(Boolean).join(" · ") + ". Pagou outro valor? Toque em Mudar valor e depois na forma de pagamento.";
    P.perguntarForma("Como o cliente pagou?", detalhe, { valor: p.valor, gorjeta: p.gorjeta }).then(function (r) {
      if (!r) return;
      var corpo = { id: p.id };
      if (r.forma !== p.forma_pagamento) corpo.forma_pagamento = r.forma;
      if (r.valor !== undefined) corpo.valor = r.valor;
      if (r.gorjeta !== undefined) corpo.gorjeta = r.gorjeta;
      if (corpo.forma_pagamento === undefined && corpo.valor === undefined && corpo.gorjeta === undefined) return;
      P.acao(botao, P.api("/api/pedido", { metodo: "PATCH", corpo: corpo })
        .then(function (x) {
          var novo = (x && x.pedido) || {};
          var valor = novo.valor == null ? null : Number(novo.valor);
          var gorjeta = Number(novo.gorjeta) || 0;
          var texto = corpo.valor !== undefined ? "Valor ajustado: " + (valor == null ? "sem preço" : P.brl(valor)) + " no " + P.formaNome(r.forma) + "."
            : corpo.forma_pagamento !== undefined ? "Pagamento mudado para " + P.formaNome(r.forma) + "." : "";
          if (corpo.gorjeta !== undefined) texto += (texto ? " " : "") + (gorjeta ? "Gorjeta: " + P.brl(gorjeta) + "." : "Sem gorjeta.");
          P.toast(texto, "ok");
          return carregar();
        })
        .catch(function (e) { P.toast(e.message, "erro"); carregar(); }));
    });
  }

  // Vendas de produto do dia (pedido do Tiago, 03/12): registrar uma venda esquecida e ajustar o valor e a forma ou desfazer
  // uma venda, sem sair do caixa. Como os atendimentos, só com o caixa aberto: o fechamento guarda a foto do dia.
  function desenharVendas(j, c) {
    el.vendas.hidden = !c || !!c.fechado_em;
    if (el.vendas.hidden) return;
    var lista = j.vendas || [];
    var nova = h("button", { type: "button", class: "botao p principal" }, [P.icone("mais_um"), "Registrar venda"]);
    nova.onclick = function () { P.venderProduto(contextoDaAgenda(), { dia: j.dia }); };
    P.trocar(el.vendas, [
      h("div", { class: "cartao-topo" }, [h("h2", { texto: "Vendas de produtos" }), nova]),
      h("p", { class: "nota p", texto: lista.length
        ? "Vendeu por outro valor ou marcou a forma errada? Toque em Ajustar. Registrou por engano? Em Ajustar, toque em Desfazer venda."
        : "Nenhuma venda de produto " + (j.dia === j.hoje ? "hoje" : "neste dia") + ". Esqueceu de registrar alguma? Toque em Registrar venda." }),
      lista.length ? h("div", { class: "lista" }, lista.map(function (v) {
        var aj = h("button", { type: "button", class: "botao mini", texto: "Ajustar", "aria-label": "Ajustar a venda de " + v.produto });
        aj.onclick = function () { ajustarVenda(v); };
        var quem = [v.cliente, v.profissional].filter(Boolean).join(" · ");
        return h("div", { class: "cx-mov" }, [
          h("span", { class: "hora", texto: v.criado_em ? hora(v.criado_em) : "" }),
          h("div", { class: "cresce" }, [h("b", { texto: (v.unidades > 1 ? v.unidades + "× " : "") + v.produto }), quem ? h("small", { texto: quem }) : null]),
          h("span", { class: "cx-forma" }, [h("b", { texto: v.forma_pagamento ? P.formaNome(v.forma_pagamento) : "Sem forma" }), h("small", { texto: P.brl(v.valor) })]),
          aj,
        ]);
      })) : null,
    ]);
  }

  // Ajustar a venda: o valor que o cliente pagou (por unidade, quando foram várias) e a forma; na prótese, também por quanto pegou.
  // Produto ou quantidade errada: desfaz e registra de novo (a unidade volta para o estoque).
  function ajustarVenda(v) {
    var cadaUm = !v.variavel && v.unidades > 1;
    var preco = campoValor(v.variavel ? "Vendeu por (R$)" : cadaUm ? "Valor de cada unidade (R$)" : "Valor pago (R$)", valorBr(v.precoUnit));
    var custo = v.variavel ? campoValor("Pegou por, o custo (R$)", v.custoUnit == null ? "" : valorBr(v.custoUnit)) : null;
    var total = h("p", { class: "nota p" });
    function atualizarTotal() {
      var n = numero(preco.input.value);
      total.textContent = cadaUm && n != null && !isNaN(n) ? "Total: " + P.brl(r2(n * v.unidades)) + " (" + v.unidades + " × " + P.brl(n) + ")." : "";
      total.hidden = !total.textContent;
    }
    preco.input.addEventListener("input", atualizarTotal);
    atualizarTotal();
    var forma = h("select", { "aria-label": "Forma de pagamento" }, [h("option", { value: "", texto: "Escolha" })].concat(P.FORMAS.map(function (f) { return h("option", { value: f[0], texto: f[1] }); })));
    forma.value = v.forma_pagamento || "";
    var oque = (v.unidades > 1 ? v.unidades + " unidades de " : "") + v.produto;
    P.janela({
      titulo: "Ajustar venda",
      conteudo: h("div", { class: "grade" }, [
        h("p", { class: "nota p", texto: [oque, v.cliente, v.criado_em ? "às " + hora(v.criado_em) : ""].filter(Boolean).join(" · ") }),
        custo ? custo.label : null,
        preco.label,
        total,
        h("label", { class: "campo" }, ["Forma de pagamento", forma]),
        h("p", { class: "nota p", texto: "Produto ou quantidade errada? Toque em Desfazer venda e registre de novo." + (v.variavel ? "" : " Ao desfazer, " + (v.unidades > 1 ? "as unidades voltam" : "a unidade volta") + " para o estoque.") }),
      ]),
      acoes: [{ texto: "Desfazer venda", classe: "perigo", valor: "desfazer" }, { texto: "Voltar", valor: "cancelar" }, { texto: "Salvar", classe: "principal", valor: "ok" }],
      validar: function (valor) {
        if (valor !== "ok") return "";
        var n = numero(preco.input.value);
        if (n == null || isNaN(n) || n > 100000) return "Valor inválido. Ex.: 35,00";
        if (custo) { var cu = numero(custo.input.value); if (cu == null || isNaN(cu) || cu > 100000) return "Pegou por inválido. Ex.: 1500,00"; }
        return forma.value ? "" : "Escolha a forma de pagamento.";
      },
    }).then(function (r) {
      if (r.valor === "desfazer") { desfazerVenda(v, oque); return; }
      if (r.valor !== "ok") return;
      var corpo = { acao: "ajustar-venda", id: v.id, forma_pagamento: forma.value, preco: preco.input.value.trim() };
      if (custo) corpo.custo = custo.input.value.trim();
      P.api("/api/equipe?area=produtos", { corpo: corpo })
        .then(function (x) { P.toast("Venda ajustada: " + v.produto + ", " + P.brl(x.valor) + " no " + P.formaNome(x.forma_pagamento) + ".", "ok"); return carregar(); })
        .catch(function (e) { P.toast(e.message, "erro"); carregar(); });
    });
  }

  function desfazerVenda(v, oque) {
    var some = "a venda sai do caixa, do Financeiro" + (v.cliente ? " e da ficha do cliente" : "") + (v.variavel ? "." : ", e o estoque volta.");
    P.confirmar("Desfazer a venda?", oque + " (" + P.brl(v.valor) + "): " + some, "Desfazer venda", true).then(function (ok) {
      if (!ok) return;
      P.api("/api/equipe?area=produtos", { corpo: { acao: "desfazer-venda", id: v.id } })
        .then(function () { P.toast("Venda desfeita: " + v.produto + ".", "ok"); return carregar(); })
        .catch(function (e) { P.toast(e.message, "erro"); carregar(); });
    });
  }

  function desenharSemCaixa(j, ehHoje) {
    // Dia que já passou sem caixa (pedido do Tiago, 04/12): o dono abre o caixa daquele dia, até 60 dias atrás, para registrar como
    // os clientes pagaram, as vendas e as retiradas, e fecha com a contagem. Mais antigo que isso: só o aviso.
    var passado = !ehHoje && j.podeAbrir === true;
    if (!ehHoje && !passado) {
      P.trocar(el.principal, [h("h2", { texto: "Caixa de " + P.dataBr(j.dia) }), P.vazio("🗄️", "Não houve caixa neste dia." +
        (j.podeAbrir === false ? " Só dá para abrir o caixa de um dia de até " + (j.diasParaReabrir || 60) + " dias atrás." : ""))]);
      return;
    }
    var t = campoValor(passado ? "Troco na gaveta no começo do dia (R$)" : "Troco na gaveta (R$)", j.trocoSugerido != null ? valorBr(j.trocoSugerido) : "");
    var abrir = h("button", { type: "button", class: "botao principal g cheio" }, [P.icone("dinheiro"), passado ? "Abrir o caixa deste dia" : "Abrir o caixa"]);
    abrir.onclick = function () {
      if (isNaN(numero(t.input.value))) { P.toast("Troco inválido. Ex.: 100,00", "erro"); return; }
      P.acao(abrir, api({ acao: "abrir", troco: t.input.value }).then(function () {
        P.toast(passado ? "Caixa de " + P.dataBr(j.dia) + " aberto. Registre o que faltou e feche com a contagem." : "Caixa aberto. Bom trabalho!", "ok");
        return carregar();
      }).catch(function (e) { P.toast(e.message, "erro"); }));
    };
    P.trocar(el.principal, [
      h("div", { class: "cartao-topo" }, [h("h2", { texto: passado ? "Abrir o caixa de " + P.dataBr(j.dia) : "Abrir o caixa" }), h("span", { class: "selo selo-neutro", texto: passado ? "Sem caixa" : "Fechado" })]),
      h("p", { class: "nota p", texto: passado ? "Não houve caixa neste dia. Abra para registrar como os clientes pagaram, as vendas e as retiradas desse dia. Depois, feche com a contagem."
        : "Antes do primeiro cliente, conte o dinheiro que já está na gaveta. Esse é o troco do dia." }),
      t.label,
      j.trocoSugerido != null ? h("p", { class: "nota p", texto: (passado ? "No fechamento anterior a esse dia ficaram " : "No último fechamento ficaram ") + P.brl(j.trocoSugerido) + " de troco na gaveta." }) : null,
      abrir,
    ]);
  }

  function desenharAberto(j, c) {
    var partes = [P.brl(j.troco) + " de troco"];
    if (j.entradas.dinheiro) partes.push("+ " + P.brl(j.entradas.dinheiro) + " em dinheiro");
    if (j.reforcos) partes.push("+ " + P.brl(j.reforcos) + " de reforço");
    if (j.retiradas) partes.push("− " + P.brl(j.retiradas) + " de retiradas");
    var ret = h("button", { type: "button", class: "botao g", onclick: function () { retirada(); } }, [P.icone("baixar"), "Retirada"]);
    var ref = h("button", { type: "button", class: "botao g", onclick: reforco }, [P.icone("mais_um"), "Reforço"]);
    var fec = h("button", { type: "button", class: "botao principal g cheio", onclick: fechar }, [P.icone("check"), "Fechar o caixa"]);
    var antes = contagemAnterior(c);
    // Caixa de um dia que já passou, aberto depois (pedido do Tiago, 04/12): o selo diz em que dia foi aberto
    var abertoDepois = c.aberto_em && diaBr(c.aberto_em) > j.dia ? diaBr(c.aberto_em) : null;
    P.trocar(el.principal, [
      h("div", { class: "cartao-topo" }, [h("h2", { texto: "Caixa aberto" }), h("span", { class: "selo selo-ok", texto: antes ? "Reaberto" : abertoDepois ? "Aberto em " + P.dataBr(abertoDepois) : "Desde " + hora(c.aberto_em) })]),
      antes ? h("p", { class: "nota p", texto: "Caixa reaberto: ajuste o que precisar e feche de novo com uma nova contagem. " + textoContagemAnterior(antes) }) : null,
      h("div", { class: "cx-gaveta" }, [
        h("span", { class: "nota p", texto: "Deve ter na gaveta agora" }),
        h("b", { class: "cx-grande", texto: P.brl(j.esperado) }),
        h("span", { class: "nota p", texto: partes.join(" ") + "." }),
      ]),
      h("div", { class: "grade d2" }, [ret, ref]),
      fec,
    ]);
  }

  function desenharFechado(j, c, ehHoje) {
    var esperado = Number(c.esperado), contado = Number(c.contado), dif = r2(contado - esperado);
    var fica = c.fica_troco == null ? null : Number(c.fica_troco);
    var filhos = [
      h("div", { class: "cartao-topo" }, [h("h2", { texto: "Caixa fechado" }), seloDiferenca(dif)]),
      h("p", { class: "nota p", texto: "Fechado às " + hora(c.fechado_em) + ". O sistema esperava " + P.brl(esperado) + " e foram contados " + P.brl(contado) + ": " + textoDiferenca(dif) + "." }),
      h("div", { class: "cx-linhas" }, [
        linha("Esperado na gaveta", esperado),
        linha("Contado", contado),
        fica != null ? linha("Ficou de troco", fica) : null,
        fica != null ? linha("Recolhido (guardado ou levado)", r2(contado - fica)) : null,
      ]),
      c.observacao ? h("p", { class: "nota p", texto: "Observação: " + c.observacao }) : null,
      contagemAnterior(c) ? h("p", { class: "nota p", texto: "Este caixa foi reaberto e fechado de novo. " + textoContagemAnterior(contagemAnterior(c)) }) : null,
    ];
    // Reabrir o caixa (pedidos do Tiago, 03/12 e 04/12): o de hoje ou o de um dia que já passou, aberto pelo "Dia a dia", pelos
    // últimos fechamentos ou pelo aviso. É o caminho para ajustar atendimentos, vendas e retiradas daquele dia. O fechamento é
    // desfeito e o caixa volta a ficar aberto até fechar de novo. Só o dono tem a aba Caixa (o servidor também recusa o barbeiro),
    // e só até 60 dias atrás (o mesmo limite da venda com data antiga): mais antigo, a tela explica em vez do botão.
    if (j.podeReabrir === false) {
      filhos.push(h("p", { class: "nota p", texto: "Este caixa é de mais de " + (j.diasParaReabrir || 60) + " dias atrás: não dá mais para reabrir." }));
    } else {
      var re = h("button", { type: "button", class: "botao" }, "Reabrir o caixa");
      re.onclick = function () {
        P.confirmar(ehHoje ? "Reabrir o caixa?" : "Reabrir o caixa de " + P.dataBr(j.dia) + "?",
          "O fechamento é desfeito e o caixa volta a ficar aberto. Dá para ajustar os atendimentos, as vendas e as retiradas" + (ehHoje ? "" : " desse dia") +
          ". Depois, feche de novo com uma nova contagem.", "Reabrir")
          .then(function (ok) { if (ok) enviar({ acao: "reabrir" }, "Caixa reaberto. Ajuste o que precisar e feche de novo."); });
      };
      filhos.push(h("div", { class: "linha" }, re));
    }
    P.trocar(el.principal, filhos);
  }

  // A conta da gaveta: troco + dinheiro + reforços − cada tipo de retirada = o que deve ter
  function desenharConta(c, r) {
    el.conta.hidden = !c;
    if (!c) return;
    var esperado = c.fechado_em ? Number(c.esperado) : dados.esperado;
    var linhas = [linha("Troco da abertura", r.troco), linha("+ Dinheiro recebido", r.entradas.dinheiro)];
    if (r.reforcos) linhas.push(linha("+ Reforços", r.reforcos));
    if (r.retiradasPor) Object.keys(NA_CONTA).forEach(function (k) { if (r.retiradasPor[k]) linhas.push(linha("− " + NA_CONTA[k], r.retiradasPor[k])); });
    else if (r.retiradas) linhas.push(linha("− Retiradas", r.retiradas));
    linhas.push(linha("= Deve ter na gaveta", esperado, "total"));
    var fora = [["pix", "Pix"], ["debito", "Débito"], ["credito", "Crédito"], ["parcelado", "Crédito parcelado"], ["sem", "Sem forma informada"]]
      .filter(function (f) { return r.entradas[f[0]]; })
      .map(function (f) { return f[1] + " " + P.brl(r.entradas[f[0]]); });
    P.trocar(el.conta, [
      h("h2", { texto: "Conta da gaveta" }),
      h("div", { class: "cx-linhas" }, linhas),
      h("p", { class: "nota p", texto: fora.length ? "Fora da gaveta (entra direto na conta): " + fora.join(" · ") + "." : "Pix e cartão não passam pela gaveta: entram direto na conta." }),
      r.entradas.presente ? h("p", { class: "nota p", texto: textoPresente(r.entradas.presente) }) : null,
      // Gorjetas (fase 55): já estão nas formas acima (a de dinheiro, na gaveta) e são dos barbeiros
      r.gorjetas ? h("p", { class: "nota p", texto: "Gorjetas: " + P.brl(r.gorjetas) + " (são dos barbeiros; já estão nas formas de pagamento e somam no que falta pagar a cada um)." }) : null,
    ]);
  }

  function desenharMovimentos(j, c) {
    el.movs.hidden = !c;
    if (!c) return;
    var aberto = !c.fechado_em;
    var lista = j.movimentos.map(function (m) {
      var retirou = m.tipo === "retirada";
      var nome = retirou ? NO_REGISTRO[m.categoria] || "Retirada" : "Reforço";
      var detalhe = [m.profissional, m.motivo].filter(Boolean).join(" · ");
      var apagar = null;
      if (aberto) {
        apagar = h("button", { type: "button", class: "botao mini perigo", "aria-label": "Apagar " + nome.toLowerCase() + " de " + P.brl(m.valor) }, P.icone("lixo"));
        apagar.onclick = function () { apagarRegistro(m, nome); };
      }
      return h("div", { class: "cx-mov" }, [
        h("span", { class: "hora", texto: hora(m.criado_em) }),
        h("div", { class: "cresce" }, [h("b", { texto: nome }), detalhe ? h("small", { texto: detalhe }) : null]),
        h("span", { class: "valor", texto: (retirou ? "− " : "+ ") + P.brl(m.valor) }),
        apagar,
      ]);
    });
    P.trocar(el.movs, [
      h("h2", { texto: "Retiradas e reforços" }),
      lista.length ? h("div", { class: "lista" }, lista)
        : h("p", { class: "nota p", texto: aberto ? "Nada ainda. Tirou dinheiro da gaveta? Toque em \"Retirada\"." : "Nenhuma retirada ou reforço neste dia." }),
    ]);
  }

  // Comissões do dia (pedido do Tiago, 03/12): a comissão de cada barbeiro nos atendimentos realizados no dia, o que já foi pago
  // a ele pela gaveta neste dia (retirada "Pagar barbeiro") e o que falta. Com o caixa aberto, "Pagar" abre a retirada preenchida.
  function desenharComissoes(j, c, ehHoje) {
    var k = j.comissoes;
    el.comissoes.hidden = !k || !k.profissionais.length;
    if (el.comissoes.hidden) return;
    var aberto = !!c && !c.fechado_em;
    var naEquipe = {};
    (j.profissionais || []).forEach(function (p) { naEquipe[p.id] = true; });
    var t = k.total;
    var selo = t.falta > 0 ? h("span", { class: "selo selo-info", texto: "Falta " + P.brl(t.falta) })
      : t.comissao > 0 && t.falta === 0 ? h("span", { class: "selo selo-ok", texto: "Tudo pago" }) : null;
    var linhas = k.profissionais.filter(function (p) { return p.atendimentos || p.pago; }).map(function (p) {
      var detalhe = [plural(p.atendimentos, "atendimento", "atendimentos"), p.presente ? "cartão presente " + P.brl(p.presente) : "", "comissão " + P.brl(p.comissao) + (p.produtos ? " (produtos " + P.brl(p.produtos) + ")" : ""), p.gorjetas ? "gorjetas " + P.brl(p.gorjetas) : "", p.pago ? "já pago " + P.brl(p.pago) : ""].filter(Boolean).join(" · ");
      if (!p.comissao && p.comissaoPct == null && p.atendimentos) detalhe += " · sem % de comissão (defina no Financeiro)";
      var direita;
      if (aberto && p.falta > 0 && naEquipe[p.id]) {
        direita = h("button", { type: "button", class: "botao p principal", texto: "Pagar " + P.brl(p.falta) });
        direita.onclick = function () { retirada({ categoria: "vale", profissionalId: p.id, valor: p.falta }); };
      } else if (p.falta > 0) direita = h("span", { class: "selo selo-info", texto: "Falta " + P.brl(p.falta) });
      else if (p.falta < 0) direita = h("span", { class: "selo selo-neutro", texto: "Pago a mais " + P.brl(-p.falta) });
      else direita = h("span", { class: "selo selo-ok", texto: p.comissao ? "Tudo pago" : "Sem comissão" });
      return h("div", { class: "cx-mov" }, [h("div", { class: "cresce" }, [h("b", { texto: p.nome }), h("small", { texto: detalhe })]), direita]);
    });
    var nota = aberto ? "\"Pagar\" registra uma retirada da gaveta para o barbeiro e desconta do que falta. "
      : c ? "Para pagar pela gaveta, reabra o caixa. " : ehHoje ? "Para pagar pela gaveta, abra o caixa. " : "";
    // Botão fixo com o caixa aberto (o Tiago não achou o Pagar num dia sem comissão, 03/12): adiantamento, comissão de outros dias
    // ou de um barbeiro que ainda não atendeu. Abre a retirada "Pagar barbeiro" sem barbeiro e sem valor.
    var pagarOutro = null;
    if (aberto && (j.profissionais || []).length) {
      pagarOutro = h("button", { type: "button", class: "botao" }, [P.icone("dinheiro"), "Pagar barbeiro"]);
      pagarOutro.onclick = function () { retirada({ categoria: "vale" }); };
    }
    P.trocar(el.comissoes, [
      h("div", { class: "cartao-topo" }, [h("h2", { texto: ehHoje ? "Comissões de hoje" : "Comissões de " + P.dataBr(j.dia) }), selo]),
      linhas.length ? h("div", { class: "lista" }, linhas)
        : h("p", { class: "nota p", texto: (ehHoje ? "Nenhum atendimento marcado como Realizado hoje ainda." : "Nenhum atendimento marcado como Realizado neste dia.") + " A comissão entra quando o atendimento é marcado como Realizado." }),
      pagarOutro ? h("div", { class: "linha" }, pagarOutro) : null,
      h("p", { class: "nota p" }, [nota + "Semana, mês ou outro período: ", h("a", { href: P.link("financeiro.html") + "#comissoes", texto: "comissões no Financeiro" }), "."]),
    ]);
  }

  function desenharHistorico(j) {
    var lista = (j.historico || []).filter(function (x) { return x.dia !== j.dia; });
    el.hist.hidden = !lista.length;
    if (!lista.length) return;
    P.trocar(el.hist, [
      h("h2", { texto: "Últimos fechamentos" }),
      h("div", { class: "lista" }, lista.map(function (x) {
        var ver = h("button", { type: "button", class: "botao p", texto: "Ver" });
        ver.onclick = function () { dia = x.dia === j.hoje ? null : x.dia; mes = null; carregar(); window.scrollTo(0, 0); };
        var info = [x.total != null ? "entrou " + P.brl(x.total) : "", x.ficaTroco != null ? "ficou " + P.brl(x.ficaTroco) + " de troco" : ""].filter(Boolean).join(" · ");
        return h("div", { class: "cx-mov" }, [
          h("div", { class: "cresce" }, [h("b", { texto: P.diaCurto(x.dia) }), info ? h("small", { texto: info }) : null]),
          seloDiferenca(x.diferenca),
          ver,
        ]);
      })),
    ]);
  }

  // ---------- resultado do dia e dia a dia do mês (pedido do Tiago, 03/12) ----------
  // A conta é a do Financeiro (lib/financeiro-calculo.js): Pix e cartão entram no faturamento, o gasto fixo entra como o valor
  // do mês dividido por 30 e a sobra ou a falta do fechamento entra no lucro. A gaveta é outra conta, só do dinheiro.
  var QTD = { servicos: ["atendimento", "atendimentos"], clube: ["mensalidade", "mensalidades"], produtos: ["unidade", "unidades"], protese: ["peça", "peças"] };
  var SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
  function plural(n, um, varios) { return n + " " + (n === 1 ? um : varios); }
  // "Cartão presente: R$ 50,00 (não entra dinheiro)." O serviço foi dado de presente: o barbeiro recebe a comissão, a gaveta não muda.
  function textoPresente(valor, qtd) { return "Cartão presente: " + P.brl(valor) + (qtd ? " em " + plural(qtd, "atendimento", "atendimentos") : "") + " (não entra dinheiro)."; }
  // 1.554,00 (a tabela avisa que os valores são em reais)
  function numBr(n) { return Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function diaMes(iso) { return SEMANA[new Date(iso + "T12:00:00Z").getUTCDay()] + " " + iso.slice(8, 10) + "/" + iso.slice(5, 7); }
  function nomeDoMes(m) {
    var p = m.split("-");
    var t = new Date(Date.UTC(+p[0], +p[1] - 1, 15)).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function mesVizinho(m, passo) { var p = m.split("-"); return new Date(Date.UTC(+p[0], +p[1] - 1 + passo, 1)).toISOString().slice(0, 7); }

  // De onde veio cada receita, cada custo e o lucro do dia. Linha zerada não aparece (menos Serviços).
  function desenharResultado(j) {
    var r = j.resultado;
    el.resultado.hidden = !r;
    if (!r) return;
    var receitas = r.receitas.filter(function (x) { return x.valor || x.chave === "servicos"; }).map(function (x) {
      var q = QTD[x.chave] && x.qtd ? " (" + plural(x.qtd, QTD[x.chave][0], QTD[x.chave][1]) + ")" : "";
      return linha(x.rotulo + q, x.valor);
    });
    var custos = r.custos.filter(function (x) { return x.valor; }).map(function (x) { return linha(x.rotulo, x.valor); });
    var linhas = [h("span", { class: "cx-sub", texto: "Receitas" })].concat(receitas, [linha("= Faturamento", r.faturamento, "total")]);
    linhas.push(h("span", { class: "cx-sub", texto: "Custos" }));
    linhas = linhas.concat(custos.length ? custos : [h("span", { class: "nota p", texto: "Nenhum custo neste dia." })], [linha("= Custo", r.custo, "total")]);
    if (r.diferencaCaixa) linhas.push(linha(r.diferencaCaixa > 0 ? "+ Sobra no fechamento da gaveta" : "− Falta no fechamento da gaveta", Math.abs(r.diferencaCaixa)));
    linhas.push(linha(r.lucro < 0 ? "= Prejuízo do dia" : "= Lucro do dia", Math.abs(r.lucro), "total " + (r.lucro < 0 ? "neg" : "pos")));
    var notas = ["Pix e cartão entram no faturamento, mesmo sem passar pela gaveta.", "Gastos fixos: o valor do mês dividido por 30.", "É a mesma conta do Financeiro."];
    // Cartão presente (fase 51): não é receita; a comissão do barbeiro já está nos custos
    if (r.presente && r.presente.valor) notas.unshift(textoPresente(r.presente.valor, r.presente.qtd) + " A comissão do barbeiro entra nos custos.");
    // Gorjetas (fase 55): do barbeiro; não são receita nem custo
    if (r.gorjetas) notas.unshift("Gorjetas: " + P.brl(r.gorjetas) + " (são dos barbeiros: não entram no faturamento nem no lucro).");
    // Marcados que ainda não viraram Realizado: os que já aconteceram entram sozinhos ao fechar o caixa (pedido do Tiago, 15/12)
    if (j.aContar) notas.unshift((j.aContar === 1 ? "1 atendimento marcado entra" : j.aContar + " atendimentos marcados entram") + " como Realizado ao fechar o caixa e ainda não " + (j.aContar === 1 ? "está" : "estão") + " nesta conta.");
    if (j.pendentes > (j.aContar || 0)) notas.unshift(((j.pendentes - (j.aContar || 0)) === 1 ? "1 atendimento que ainda não chegou na hora fica" : (j.pendentes - (j.aContar || 0)) + " atendimentos que ainda não chegaram na hora ficam") + " fora desta conta.");
    // Taxa da maquininha (opcional): o que já foi informado e o botão para informar ou mudar
    var t = j.taxas || {};
    var informadas = TAXAS.filter(function (f) { return t[f[0]] != null; }).map(function (f) { return f[2] + " " + pctBr(t[f[0]]) + "%"; });
    var bt = h("button", { type: "button", class: "botao p", texto: informadas.length ? "Mudar taxas" : "Informar taxas" });
    bt.onclick = function () { taxasDaMaquininha(t); };
    P.trocar(el.resultado, [
      h("div", { class: "cartao-topo" }, [
        h("h2", { texto: j.dia === j.hoje ? "Resultado de hoje" : "Resultado de " + P.dataBr(j.dia) }),
        h("span", { class: "selo " + (r.lucro < 0 ? "selo-erro" : "selo-ok"), texto: (r.lucro < 0 ? "Prejuízo " : "Lucro ") + P.brl(Math.abs(r.lucro)) }),
      ]),
      h("div", { class: "cx-linhas" }, linhas),
      h("p", { class: "nota p", texto: notas.join(" ") }),
      h("div", { class: "cx-taxas" }, [h("span", { class: "nota p", texto: "Taxa da maquininha: " + (informadas.length ? informadas.join(" · ") : "não informada (opcional)") + "." }), bt]),
    ]);
  }

  // Taxa da maquininha (opcional; pedido do Tiago, 03/12): a % de cada operação. Ela entra como custo no resultado do dia e
  // no Financeiro; a conta da gaveta não muda. Campo vazio = sem taxa naquela operação.
  var TAXAS = [["debito", "Débito (%)", "débito", "1,99"], ["credito", "Crédito à vista (%)", "crédito", "4,99"], ["parcelado", "Crédito parcelado (%)", "parcelado", "9,90"]];
  // 5 → "5"; 9.9 → "9,90" (como no extrato da maquininha)
  function pctBr(n) { n = Number(n); return (Number.isInteger(n) ? String(n) : n.toFixed(2)).replace(".", ","); }
  function taxasDaMaquininha(t) {
    var campos = TAXAS.map(function (f) {
      var c = campoValor(f[1], t[f[0]] == null ? "" : pctBr(t[f[0]]));
      c.input.placeholder = "Ex.: " + f[3];
      c.input.maxLength = 5;
      return { chave: f[0], campo: c };
    });
    P.janela({
      titulo: "Taxas da maquininha",
      conteudo: h("div", { class: "grade" }, [
        h("p", { class: "nota p", texto: "Opcional. Informe quanto a maquininha cobra em cada operação: a taxa entra como custo no resultado do dia e no Financeiro. Deixe em branco o que não quiser usar." }),
      ].concat(campos.map(function (x) { return x.campo.label; }))),
      acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Salvar taxas", classe: "principal", valor: "ok" }],
      validar: function () {
        for (var i = 0; i < campos.length; i++) {
          var n = numero(campos[i].campo.input.value);
          if (n !== null && (isNaN(n) || n > 30)) return "Taxa inválida: use um número de 0 a 30. Ex.: 4,99";
        }
        return "";
      },
    }).then(function (r) {
      if (r.valor !== "ok") return;
      var corpo = { acao: "taxas" };
      campos.forEach(function (x) { corpo[x.chave] = x.campo.input.value.trim(); });
      enviar(corpo, "Taxas da maquininha salvas.");
    });
  }

  // Faturamento, custo e lucro de cada dia do mês (o mais recente em cima) e o total. Tocar num dia abre o caixa dele.
  function desenharDias(j) {
    var m = j.diaADia;
    el.dias.hidden = !m;
    if (!m) return;
    var mesHoje = j.hoje.slice(0, 7);
    var ant = h("button", { type: "button", class: "botao mini", "aria-label": "Mês anterior", texto: "‹" });
    ant.onclick = function () { mes = mesVizinho(m.mes, -1); P.acao(ant, carregar()); };
    var prox = h("button", { type: "button", class: "botao mini", "aria-label": "Próximo mês", texto: "›", disabled: m.mes >= mesHoje });
    prox.onclick = function () { var n = mesVizinho(m.mes, 1); mes = n >= mesHoje ? null : n; P.acao(prox, carregar()); };
    function celulas(rotulo, x) {
      return [h("span", { texto: rotulo }), h("span", { class: "num", texto: numBr(x.faturamento) }), h("span", { class: "num", texto: numBr(x.custo) }), h("span", { class: "num" + (x.lucro < 0 ? " neg" : ""), texto: numBr(x.lucro) })];
    }
    var linhas = m.dias.map(function (x) {
      var b = h("button", { type: "button", class: "cx-dia" + (x.dia === j.dia ? " atual" : ""), "aria-label": "Ver o caixa de " + P.dataBr(x.dia) }, celulas(diaMes(x.dia), x));
      b.onclick = function () { dia = x.dia === j.hoje ? null : x.dia; carregar(); window.scrollTo(0, 0); };
      return b;
    });
    P.trocar(el.dias, [
      h("div", { class: "cartao-topo" }, [h("h2", { texto: "Dia a dia" }), h("div", { class: "cx-mes" }, [ant, h("b", { texto: nomeDoMes(m.mes) }), prox])]),
      h("div", { class: "cx-dias" }, [
        h("div", { class: "cx-dia cab" }, [h("span", { texto: "Dia" }), h("span", { class: "num", texto: "Faturamento" }), h("span", { class: "num", texto: "Custo" }), h("span", { class: "num", texto: "Lucro" })]),
      ].concat(linhas, [h("div", { class: "cx-dia tot" }, celulas("Total", m.total))])),
      h("p", { class: "nota p", texto: "Valores em reais. Toque num dia para ver o caixa e o resultado dele. Dia sem movimento mostra só a parte dos gastos fixos." }),
    ]);
  }

  // ---------- janelas ----------
  // pre (opcional): { categoria, profissionalId, valor }. O "Pagar" do cartão de comissões abre já com o barbeiro e o que falta.
  function retirada(pre) {
    pre = pre || {};
    var valor = campoValor("Valor (R$)", pre.valor > 0 ? valorBr(pre.valor) : "");
    var barbeiros = dados.profissionais || [];
    var escolhida = CATEGORIAS[pre.categoria] && (pre.categoria !== "vale" || barbeiros.length) ? pre.categoria : "despesa";
    var desc = campoTexto("Descrição (opcional)", CATEGORIAS[escolhida][2]);
    var selBarbeiro = h("select", null, [h("option", { value: "", texto: "Escolha o barbeiro" })].concat(barbeiros.map(function (p) { return h("option", { value: p.id, texto: p.nome, selected: p.id === pre.profissionalId }); })));
    var campoBarbeiro = h("label", { class: "campo", hidden: escolhida !== "vale" }, [h("span", { texto: "Barbeiro" }), selBarbeiro]);
    var opcoes = Object.keys(CATEGORIAS).filter(function (k) { return k !== "vale" || barbeiros.length; }).map(function (k) {
      var radio = h("input", { type: "radio", name: "categoria", value: k, checked: k === escolhida });
      radio.onchange = function () { escolhida = k; campoBarbeiro.hidden = k !== "vale"; desc.input.placeholder = CATEGORIAS[k][2]; };
      return h("label", { class: "cx-opcao" }, [radio, h("span", null, [h("b", { texto: CATEGORIAS[k][0] }), h("small", { texto: CATEGORIAS[k][1] })])]);
    });
    P.janela({
      titulo: "Retirada da gaveta",
      conteudo: h("div", { class: "grade" }, [
        h("p", { class: "nota p", texto: "Na gaveta agora: " + P.brl(dados.esperado) + "." }),
        valor.label,
        h("fieldset", { class: "campo-grupo" }, [h("legend", { texto: "Para quê?" }), h("div", { class: "cx-opcoes" }, opcoes)]),
        campoBarbeiro,
        desc.label,
      ]),
      acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Registrar retirada", classe: "principal", valor: "ok" }],
      validar: function () {
        if (!(numero(valor.input.value) > 0)) return "Informe o valor. Ex.: 50,00";
        if (escolhida === "vale" && !selBarbeiro.value) return "Escolha o barbeiro.";
        return "";
      },
    }).then(function (r) {
      if (r.valor !== "ok") return;
      enviar({ acao: "movimento", tipo: "retirada", valor: valor.input.value, categoria: escolhida, profissionalId: escolhida === "vale" ? selBarbeiro.value : undefined, motivo: desc.input.value }, escolhida === "vale" ? "Pagamento ao barbeiro registrado." : "Retirada registrada.");
    });
  }

  function reforco() {
    var valor = campoValor("Valor (R$)", "");
    var desc = campoTexto("Descrição (opcional)", "Ex.: troco trocado no banco");
    P.janela({
      titulo: "Reforço de troco",
      conteudo: h("div", { class: "grade" }, [h("p", { class: "nota p", texto: "Dinheiro que você coloca na gaveta durante o dia, por exemplo para ter troco." }), valor.label, desc.label]),
      acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Registrar reforço", classe: "principal", valor: "ok" }],
      validar: function () { return numero(valor.input.value) > 0 ? "" : "Informe o valor. Ex.: 50,00"; },
    }).then(function (r) {
      if (r.valor === "ok") enviar({ acao: "movimento", tipo: "reforco", valor: valor.input.value, motivo: desc.input.value }, "Reforço registrado.");
    });
  }

  function fechar() {
    var esperado = dados.esperado;
    var contado = campoValor("Dinheiro contado na gaveta: só notas e moedas (R$)", "");
    // Caixa reaberto: sugere o troco que tinha ficado no fechamento desfeito (o dia seguinte pode já ter aberto com ele)
    var antes = contagemAnterior(dados.caixa);
    var ficaPadrao = antes && antes.fica_troco != null ? Number(antes.fica_troco) : dados.troco;
    var fica = campoValor("Fica na gaveta de troco para o próximo dia (R$)", valorBr(ficaPadrao));
    var obs = campoTexto("Observação (opcional)", "Ex.: faltou o troco de um cliente", 300);
    var resultado = h("p", { class: "cx-resultado" });
    var dica = h("p", { class: "nota p" });
    var recolhe = h("p", { class: "nota p" });
    var ficaMexido = false;
    // Pix e cartão não passam pela gaveta: ficam à parte, para ninguém somar no dinheiro contado
    var fora = [["pix", "Pix"], ["debito", "Débito"], ["credito", "Crédito"], ["parcelado", "Crédito parcelado"], ["sem", "Sem forma informada"]]
      .filter(function (f) { return dados.entradas[f[0]]; })
      .map(function (f) { return f[1] + " " + P.brl(dados.entradas[f[0]]); });
    var foraTotal = r2(dados.entradas.pix + dados.entradas.debito + dados.entradas.credito + (dados.entradas.parcelado || 0));
    function atualizar() {
      var c = numero(contado.input.value), f = numero(fica.input.value);
      var contou = c !== null && !isNaN(c);
      dica.textContent = "";
      if (!contou) { resultado.textContent = "O sistema espera " + P.brl(esperado) + " na gaveta."; resultado.className = "cx-resultado"; }
      else {
        var dif = r2(c - esperado);
        resultado.textContent = "O sistema esperava " + P.brl(esperado) + ": " + textoDiferenca(dif) + ".";
        resultado.className = "cx-resultado " + (dif === 0 ? "ok" : "alerta");
        // Sobrou justamente o valor do Pix e do cartão: quase certo que somaram o que entrou na conta
        if (foraTotal > 0 && dif > 0 && Math.abs(dif - foraTotal) < 0.01) dica.textContent = "Sobrou o mesmo valor do Pix e do cartão. Conte só o dinheiro (notas e moedas) que está na gaveta.";
      }
      recolhe.textContent = !contou || f === null || isNaN(f) ? "" : f > c ? "O troco que fica não pode passar do dinheiro contado."
        : "Você recolhe " + P.brl(r2(c - f)) + " (guarda ou leva) e deixa " + P.brl(f) + " na gaveta.";
    }
    contado.input.addEventListener("input", function () {
      var c = numero(contado.input.value);
      // Sem mexer no troco: fica o mesmo da abertura, ou tudo o que foi contado, se for menos
      if (!ficaMexido && c !== null && !isNaN(c)) fica.input.value = valorBr(Math.min(ficaPadrao, c));
      atualizar();
    });
    fica.input.addEventListener("input", function () { ficaMexido = true; atualizar(); });
    atualizar();
    // Marcado conta como Realizado (pedido do Tiago, 15/12): ao fechar, o que já aconteceu entra sozinho, sem a forma de pagamento
    // (fica em "Sem forma informada", que não é dinheiro da gaveta). Só falta mexer no que não aconteceu: Não realizado, antes.
    var aContar = dados.aContar || 0, adiante = (dados.pendentes || 0) - aContar;
    var pendentes = aContar ? h("p", { class: "aviso-faixa info", texto: (aContar === 1 ? "1 atendimento marcado entra" : aContar + " atendimentos marcados entram") + " como Realizado ao fechar. Algum não aconteceu? Volte, toque em Não realizado na lista e feche depois. Quem pagou em dinheiro e está sem forma: toque em Ajustar antes de contar a gaveta." }) : null;
    var adianteAviso = adiante > 0 ? h("p", { class: "aviso-faixa alerta", texto: (adiante === 1 ? "1 atendimento ainda não chegou" : adiante + " atendimentos ainda não chegaram") + " na hora marcada: o valor fica de fora deste fechamento." }) : null;
    P.janela({
      titulo: dados.dia === dados.hoje ? "Fechar o caixa" : "Fechar o caixa de " + P.dataBr(dados.dia),
      conteudo: h("div", { class: "grade" }, [
        h("p", { class: "nota p", texto: "A gaveta tem só dinheiro em espécie: conte as notas e as moedas. Pix e cartão entram direto na conta e não entram nesta conta." }),
        h("div", { class: "cx-linhas" }, [linha("Deve ter na gaveta", esperado)]),
        fora.length ? h("p", { class: "nota p", texto: "Fora da gaveta, não conte: " + fora.join(" · ") + "." }) : null,
        pendentes,
        adianteAviso,
        antes ? h("p", { class: "nota p", texto: textoContagemAnterior(antes) }) : null,
        contado.label,
        resultado,
        dica,
        fica.label,
        recolhe,
        obs.label,
      ]),
      acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Fechar o caixa", classe: "principal", valor: "ok" }],
      validar: function () {
        var c = numero(contado.input.value), f = numero(fica.input.value);
        if (c === null || isNaN(c)) return "Conte o dinheiro da gaveta e informe o valor.";
        if (f !== null && isNaN(f)) return "Troco inválido. Ex.: 100,00";
        if (f !== null && f > c) return "O troco que fica não pode ser maior que o dinheiro contado.";
        return "";
      },
    }).then(function (r) {
      if (r.valor !== "ok") return;
      enviar({ acao: "fechar", contado: contado.input.value, ficaTroco: fica.input.value, observacao: obs.input.value }, function (x) {
        return "Caixa fechado: " + textoDiferenca(x.diferenca) + "." + (x.realizados ? " " + (x.realizados === 1 ? "1 atendimento marcado foi contado" : x.realizados + " atendimentos marcados foram contados") + " como Realizado." : "");
      });
    });
  }

  function apagarRegistro(m, nome) {
    P.confirmar("Apagar este registro?", nome + " de " + P.brl(m.valor) + " às " + hora(m.criado_em) + ". A conta da gaveta volta a ficar sem ele.", "Apagar", true)
      .then(function (ok) { if (ok) enviar({ acao: "apagar-movimento", id: m.id }, "Registro apagado."); });
  }

  window.Caixa = { montar: montar, carregar: carregar, configurar: configurar, _: { numero: numero, textoDiferenca: textoDiferenca } };
})();
