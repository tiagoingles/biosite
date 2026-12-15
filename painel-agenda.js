// Componentes de agenda usados pelos dois painéis: cartão do pedido com as ações (confirmar,
// recusar, encerrar, remarcar, trocar serviço, cancelar, valor, WhatsApp), agendar (o dono ou o barbeiro marca o
// horário para o cliente) e encaixe (cliente que chegou sem horário),
// editor da semana (publicar vários dias) e bloqueios pontuais. Usa o painel-comum.js (window.Painel).
(function () {
  "use strict";
  var P = window.Painel;
  var h = P.h;

  // ctx: { barbearia, equipe: [{id,nome}], servicos: [{nome,preco}], dono: bool, recarregar() }
  function cartaoPedido(p, ctx, opcoes) {
    opcoes = opcoes || {};
    var hoje = P.hoje();
    var encerravel = (p.status === "confirmado" || p.status === "avulso") && p.dia <= hoje;
    var editavel = ["pendente", "confirmado", "avulso"].indexOf(p.status) > -1;
    var classe = "pedido" + (p.status === "pendente" ? " pendente" : "") + (["recusado", "cancelado", "nao_realizado"].indexOf(p.status) > -1 ? " apagado" : "");

    // Ações principais (lado a lado) e secundárias (compactas, numa linha só)
    var primarias = h("div", { class: "primarias" });
    var secundarias = h("div", { class: "secundarias" });
    function botao(onde, texto, classeBotao, icone, fn) {
      var b = h("button", { type: "button", class: "botao " + (onde === primarias ? "p " : "mini ") + (classeBotao || "") }, [icone ? P.icone(icone) : null, texto]);
      b.addEventListener("click", function () { fn(b); });
      onde.appendChild(b);
      return b;
    }

    // Sinal no Pix: o dono confere no banco e toca em "Recebi o sinal" (o pedido fica confirmado)
    if (p.sinal_status === "aguardando" && ctx.dono && (p.status === "pendente" || p.status === "confirmado")) {
      botao(primarias, "Recebi o sinal", "ok", "dinheiro", function (b) { sinalRecebido(p, ctx, b); });
    }
    if (p.status === "pendente") {
      botao(primarias, "Confirmar", "ok", "check", function (b) { decidir(p, "confirmado", ctx, b); });
      botao(primarias, "Recusar", "perigo", "x", function (b) { decidir(p, "recusado", ctx, b); });
    }
    if (encerravel) {
      botao(primarias, "Realizado", "principal", "check", function (b) { realizado(p, ctx, b); });
      botao(primarias, "Não realizado", "", null, function (b) { naoRealizado(p, ctx, b); });
    }
    // Marcou "Não realizado" sem querer (pedido do Tiago, 15/12): volta para Realizado sem perguntar nada
    if (p.status === "nao_realizado" && p.dia <= hoje) botao(secundarias, "Voltar para Realizado", "", "check", function (b) { voltarParaRealizado(p, ctx, b); });
    // Gestão de atrasos: no atendimento de hoje, "Chegou" para o aviso de atraso; atrasado, o WhatsApp vai pronto
    var hojeAtivo = p.dia === hoje && (p.status === "confirmado" || p.status === "avulso");
    var atraso = hojeAtivo && !p.chegou_em ? agoraMin() - P.min(P.hm(p.horario)) : 0;
    if (hojeAtivo && !p.chegou_em) botao(secundarias, "Chegou", "ok", "check", function (b) { marcarChegada(p, ctx, b); });
    if (hojeAtivo && !p.chegou_em && atraso >= 5) botao(secundarias, "Avisar atraso", "", "whats", function () { P.abrirWhats(textoAtraso(p, ctx), telefoneDe(p)); });
    if (editavel) botao(secundarias, "Remarcar", "", "relogio", function () { remarcar(p, ctx); });
    // Trocar o serviço no mesmo horário (o do clube segue o plano do assinante)
    if (editavel && !p.clube_assinante_id && ctx.servicos && ctx.servicos.length) botao(secundarias, "Trocar serviço", "", "tesoura", function () { trocarServico(p, ctx); });
    // Trocar o barbeiro (só o dono; vale também depois do horário e no já realizado: o cliente foi atendido por outro)
    if ((editavel || p.status === "realizado") && ctx.dono && ctx.equipe && ctx.equipe.length > 1) botao(secundarias, "Trocar barbeiro", "", "equipe", function () { trocarBarbeiro(p, ctx); });
    if (editavel && p.status !== "pendente") botao(secundarias, "Lembrete", "", "whats", function () { P.abrirWhats(P.mensagem("lembrete", p, ctx.barbearia), telefoneDe(p)); });
    // Atendimento sem cadastro do cliente: cadastrar (pelo celular dele, no painel ou ligando a um cadastro)
    if (!p.cliente_id && !p.clube_assinante_id && ["confirmado", "avulso", "realizado"].indexOf(p.status) > -1 && window.Clientes) {
      botao(secundarias, "Cadastrar", "", "clientes", function () { window.Clientes.cadastrarDoAtendimento(p, ctx); });
    }
    if (p.status !== "recusado" && p.status !== "cancelado") botao(secundarias, "Valor", "", "dinheiro", function () { editarValor(p, ctx); });
    if (editavel) botao(secundarias, "Cancelar", "perigo", "x", function (b) { cancelar(p, ctx, b); });
    var acoes = h("div", { class: "acoes" }, [primarias.childNodes.length ? primarias : null, secundarias.childNodes.length ? secundarias : null]);

    // Assinante do clube: já pagou a mensalidade, não cobra no balcão; o barbeiro ganha a comissão fixa do plano
    var clube = !!p.clube_assinante_id;
    var nomeClube = clube && p.clube_assinantes && p.clube_assinantes.nome;
    // Cliente cadastrado (pelo WhatsApp do agendamento ou no painel): mostra o nome do cadastro se for outro
    var nomeCadastro = !nomeClube && p.cliente_id && p.clientes && p.clientes.nome;
    function outro(n) { return n && n.toLowerCase() !== String(p.cliente || "").toLowerCase(); }
    // Para quem é o serviço (fase 37): filho, parente ou outra pessoa, marcado pelo cliente do atendimento
    var para = p.para_quem ? { filho: "filho(a)", parente: "parente", outro: "outra pessoa" }[p.para_quem] || "" : "";
    var meta = [
      h("span", { texto: p.cliente + (outro(nomeClube) ? " (assinante: " + nomeClube + ")" : outro(nomeCadastro) ? " (cadastro: " + nomeCadastro + ")" : "") }),
      para || p.para_nome ? h("span", { class: "para-quem", texto: "para " + [p.para_nome, para].filter(Boolean).join(" · ") }) : null,
      opcoes.mostrarBarbeiro && p.profissional ? h("span", { texto: "com " + p.profissional }) : null,
      h("span", { texto: P.duracao(p.duracao_min || 30) }),
      h("span", { texto: clube ? (Number(p.valor) ? P.brl(p.valor) + " extra" : "pago no clube") : p.valor == null ? "sem preço" : P.brl(p.valor) }),
      p.status === "realizado" && p.forma_pagamento ? h("span", { texto: P.formaNome(p.forma_pagamento) }) : null,
      clube && p.comissao_valor != null ? h("span", { texto: "comissão " + P.brl(p.comissao_valor) }) : null,
      p.codigo ? h("span", { texto: "código " + p.codigo }) : null,
      p.chegou_em ? h("span", { class: "chegou", texto: "chegou " + horaBr(p.chegou_em) }) : atraso >= 5 ? h("span", { class: "atrasado", texto: atraso + " min atrasado" }) : null,
      p.sinal_valor ? h("span", { class: p.sinal_status === "pago" ? "chegou" : "atrasado", texto: "sinal " + P.brl(p.sinal_valor) + (p.sinal_status === "pago" ? " pago" : p.sinal_status === "expirado" ? " não pago" : " aguardando") }) : null,
      // Confirmação de presença pelo celular do cliente (fase 23)
      p.cliente_resposta === "sim" ? h("span", { class: "chegou", texto: p.remarcado_em ? "✓ cliente aceitou o novo horário" : "✓ cliente confirmou" })
        : p.cliente_resposta === "nao" ? h("span", { class: "atrasado", texto: p.remarcado_em ? "não aceitou o novo horário" : "cancelou pelo celular" })
        : p.remarcado_em && editavel ? h("span", { class: "aguarda", texto: "aguardando o cliente aceitar o novo horário" + (p.horario_anterior ? " (era " + (p.dia_anterior && p.dia_anterior !== p.dia ? P.diaCurto(p.dia_anterior) + " " : "") + String(p.horario_anterior).slice(0, 5) + ")" : "") }) : null,
    ];
    return h("article", { class: classe + (clube ? " do-clube" : ""), dataset: { id: p.id } }, [
      h("div", { class: "hora" }, [h("b", { texto: P.hm(p.horario) }), opcoes.mostrarDia || p.dia !== hoje ? h("small", { texto: P.diaCurto(p.dia) }) : h("small", { texto: P.hm(p.horario_fim) ? "até " + P.hm(p.horario_fim) : "" })]),
      h("div", { class: "info" }, [
        h("div", { class: "titulo" }, [h("b", { texto: p.servico }), h("span", { class: "selos" }, [clube ? h("span", { class: "selo selo-clube", texto: "Clube · não cobrar" }) : null, p.serie_id ? h("span", { class: "selo selo-neutro", texto: "↻ Repete" }) : null, P.selo(p)])]),
        h("div", { class: "meta" }, meta),
        p.observacao ? h("p", { class: "obs", texto: p.observacao }) : null,
        P.modeloProtese(p.protese_modelo) ? h("p", { class: "obs", texto: "Modelo de prótese escolhido na câmera: " + P.modeloProtese(p.protese_modelo) }) : null,
        acoes.childNodes.length ? acoes : null,
      ]),
    ]);
  }

  function erro(e) { P.toast(e.message || "Não foi possível concluir.", "erro"); }
  // Minutos desde a meia-noite em Brasília e a hora (HH:MM) de um instante, também em Brasília
  function agoraMin() { var d = new Date(Date.now() - 3 * 36e5); return d.getUTCHours() * 60 + d.getUTCMinutes(); }
  function horaBr(iso) { return new Date(Date.parse(iso) - 3 * 36e5).toISOString().slice(11, 16); }
  function textoAtraso(p, ctx) {
    return "Oi, " + P.primeiroNome(p.cliente) + "! Estamos te esperando para o seu horário das " + P.hm(p.horario) + " na " + (ctx.barbearia || "barbearia") + ". Vai conseguir vir? Se precisar, a gente remarca.";
  }
  function sinalRecebido(p, ctx, botao) {
    P.acao(botao, P.api("/api/pedido", { corpo: { acao: "sinal-pago", id: p.id } }).then(function (r) {
      P.toast("Sinal recebido. Horário confirmado.", "ok");
      ctx.recarregar();
      return oferecerWhats("confirmado", Object.assign({}, p, r.pedido || {}), ctx, "Sinal recebido!");
    }).catch(erro));
  }
  function marcarChegada(p, ctx, botao) {
    P.acao(botao, P.api("/api/pedido", { corpo: { acao: "chegou", id: p.id } }).then(function () {
      P.toast(P.primeiroNome(p.cliente) + " chegou.", "ok");
      ctx.recarregar();
    }).catch(erro));
  }
  // WhatsApp do cliente cadastrado ligado ao pedido (abre direto a conversa dele)
  function telefoneDe(p) { return (p && p.clientes && p.clientes.telefone) || ""; }

  // Depois de decidir, oferece mandar a resposta ao cliente pelo WhatsApp (o número não é guardado)
  function oferecerWhats(tipo, p, ctx, titulo, extra) {
    // Recusou: dá para sugerir outros horários livres em vez de só avisar
    var sugerir = tipo === "recusado" && ctx.slug;
    return P.janela({
      titulo: titulo,
      conteudo: h("div", { class: "grade" }, [
        h("p", { class: "nota", texto: telefoneDe(p) ? "Quer avisar o cliente pelo WhatsApp? A mensagem já vai pronta para a conversa dele." : "Quer avisar o cliente pelo WhatsApp? A mensagem já vai pronta: é só escolher a conversa." }),
        h("p", { class: "obs", style: "white-space:pre-line", texto: P.mensagem(tipo, p, ctx.barbearia, extra) }),
      ]),
      acoes: [{ texto: "Agora não", valor: "cancelar" }].concat(sugerir ? [{ texto: "Sugerir outros horários", valor: "sugerir" }] : [], [{ texto: "Abrir WhatsApp", classe: "whats", valor: "ok" }]),
    }).then(function (r) {
      if (r.valor === "ok") P.abrirWhats(P.mensagem(tipo, p, ctx.barbearia, extra), telefoneDe(p));
      if (r.valor === "sugerir") oferecerHorarios(ctx, { profissionalId: p.profissional_id, cliente: p.cliente, telefone: telefoneDe(p), duracao: p.duracao_min, servico: p.servico, dia: p.dia });
    });
  }

  // ---------- vender produto no balcão (lib/produtos.js) ----------
  // O barbeiro vende em nome dele; o estoque baixa sozinho e o dono recebe o aviso quando chega ao mínimo
  // opcoes (opcional): { soVariaveis: só os produtos de preço variável, a prótese; titulo; aoVender: roda depois da venda;
  // dia: a data com que a venda já começa (a aba Caixa passa o dia do caixa aberto) }.
  // A aba Prótese usa soVariaveis (fase 45): o botão "Vender prótese" abre esta mesma janela, só com a prótese.
  function venderProduto(ctx, opcoes) {
    opcoes = opcoes || {};
    P.api("/api/equipe?area=produtos").then(function (j) {
      var ativos = j.produtos.filter(function (p) { return p.ativo && (!opcoes.soVariaveis || p.variavel); });
      if (!ativos.length) {
        P.janela({ titulo: opcoes.soVariaveis ? "Nenhuma prótese cadastrada" : "Nenhum produto cadastrado", conteudo: h("p", { class: "nota", texto: opcoes.soVariaveis ? "Cadastre a prótese no Financeiro, em Produtos e estoque, marcando \"Custo e preço mudam a cada venda\"." : ctx.dono ? "Cadastre os produtos no Financeiro, em Produtos e estoque." : "O dono ainda não cadastrou os produtos que a barbearia vende." }), acoes: [{ texto: "Entendi", classe: "principal", valor: "ok" }] });
        return;
      }
      var sel = h("select", { "aria-label": "Produto" }, ativos.map(function (p) { return h("option", { value: p.id, texto: p.nome + (p.variavel ? " · preço variável" :" · " + P.brl(p.preco) + (p.estoque <= 0 ? " · sem estoque" : " · " + p.estoque + " em estoque")) }); }));
      var qtd = h("input", { type: "number", min: "1", max: "100", step: "1", value: "1", inputmode: "numeric" });
      // Quem vendeu (comissão dos produtos): só o dono escolhe. Vazio = sem comissão. O barbeiro vende em nome dele.
      var vendedor = h("select", { "aria-label": "Quem vendeu" }, [h("option", { value: "", texto: "Ninguém (sem comissão)" })].concat((ctx.equipe || []).map(function (e) { return h("option", { value: e.id, texto: e.nome }); })));
      var forma = h("select", { "aria-label": "Forma de pagamento" }, [h("option", { value: "", texto: "Escolha" })].concat(P.FORMAS.map(function (f) { return h("option", { value: f[0], texto: f[1] }); })));
      // Data da venda (fase 47, pedido do Tiago, 03/12): só o dono. Começa em hoje; para registrar uma venda que foi de outro dia (por
      // exemplo, uma prótese que ficou marcada como serviço) escolhe a data, até 60 dias atrás (a mesma regra do servidor). O dinheiro
      // entra no caixa e no Financeiro daquele dia; se o caixa dele já fechou, o servidor pede para reabrir antes.
      var maisAntiga = P.somaDias(P.hoje(), -60);
      // opcoes.dia: a aba Caixa abre a janela já com o dia do caixa que está aberto na tela (fase 49)
      var diaInicial = opcoes.dia && opcoes.dia >= maisAntiga && opcoes.dia <= P.hoje() ? opcoes.dia : P.hoje();
      var dataVenda = h("input", { type: "date", value: diaInicial, min: maisAntiga, max: P.hoje(), "aria-label": "Data da venda" });
      // Produto de preço variável (a peça da prótese): sem estoque e sem preço fixo. A cada venda a pessoa diz por quanto
      // pegou (custo) e por quanto vendeu; as duas caixas começam vazias de propósito. A venda é de uma peça por vez.
      var pegou = h("input", { type: "text", inputmode: "decimal", maxlength: "12", placeholder: "0,00", autocomplete: "off", "aria-label": "Pegou por, em reais" });
      var vendeu = h("input", { type: "text", inputmode: "decimal", maxlength: "12", placeholder: "0,00", autocomplete: "off", "aria-label": "Vendeu por, em reais" });
      var resultado = h("p", { class: "nota p" });
      var caixaQtd = h("label", { class: "campo" }, ["Quantidade", qtd]);
      var caixaValores = h("div", { class: "grade" }, [h("label", { class: "campo" }, ["Pegou por (custo) R$", pegou]), h("label", { class: "campo" }, ["Vendeu por R$", vendeu]), resultado]);
      function escolhido() { return ativos.filter(function (a) { return a.id === sel.value; })[0]; }
      function numero(t) {
        var s = String(t || "").replace(/[^\d,.]/g, "");
        if (!s) return null;
        var n = Number(s.replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
        return isFinite(n) && n >= 0 ? n : null;
      }
      // Mostra os valores só no produto de preço variável; o dono vê na hora se vai dar lucro ou prejuízo (o barbeiro não vê o lucro)
      function atualizar() {
        var variavel = !!(escolhido() && escolhido().variavel);
        caixaValores.hidden = !variavel;
        caixaQtd.hidden = variavel;
        var c = numero(pegou.value), v = numero(vendeu.value);
        resultado.textContent = variavel && ctx.dono && c != null && v != null ? (v >= c ? "Lucro de " : "Atenção: prejuízo de ") + P.brl(Math.abs(Math.round((v - c) * 100) / 100)) + "." : "";
        resultado.hidden = !resultado.textContent;
      }
      // Enter não pode fechar a janela com o que a pessoa digitou: ele passa para a próxima caixa
      [[pegou, vendeu], [vendeu, forma]].forEach(function (par) { par[0].addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); par[1].focus(); } }); });
      [sel, pegou, vendeu].forEach(function (x) { x.addEventListener(x === sel ? "change" : "input", atualizar); });
      atualizar();
      // Cliente da venda (pedido do Tiago, 02/12): só o dono, porque a carteira é dele. A compra fica na ficha do cliente, junto com os
      // atendimentos. Busca pelo nome ou pelo final do telefone, como no encaixe; quem ainda não está na carteira é cadastrado ali mesmo.
      var cliente = h("input", { name: "cliente", maxlength: 80, autocomplete: "off", placeholder: "Nome ou final do telefone" });
      var cliEscolhido = null, cliNovo = false, cliEspera = null, sugestoes = h("div", { class: "sugestoes" });
      var novoTel = h("input", { type: "tel", inputmode: "tel", maxlength: 20, autocomplete: "off", placeholder: "(81) 99999-9999" });
      var novoBox = h("div", { class: "grade" }, [h("label", { class: "campo" }, ["WhatsApp do cliente novo (opcional)", novoTel])]);
      novoBox.hidden = true;
      function avisoCliente(t) { P.trocar(sugestoes, h("p", { class: "nota p", texto: t })); }
      function cadastrarNovo() {
        var t = cliente.value.trim();
        cliNovo = true;
        cliEscolhido = null;
        // Digitou o telefone na busca: ele vai para o campo do WhatsApp e o nome fica para escrever
        if (/^[\d\s().+-]+$/.test(t)) { novoTel.value = t; cliente.value = ""; }
        novoBox.hidden = false;
        avisoCliente("Cliente novo: escreva o nome e, se tiver, o WhatsApp. Ele entra na carteira de clientes e a compra já fica na ficha dele.");
        (cliente.value ? novoTel : cliente).focus();
      }
      if (ctx.dono) {
        cliente.addEventListener("input", function () {
          if (cliNovo) return;
          if (cliEscolhido && cliente.value !== cliEscolhido.nome) cliEscolhido = null;
          clearTimeout(cliEspera);
          var t = cliente.value.trim();
          if (cliEscolhido || (t.length < 2 && t.replace(/\D/g, "").length < 3)) { P.limpar(sugestoes); return; }
          cliEspera = setTimeout(function () {
            P.api("/api/equipe?area=clientes&busca=" + encodeURIComponent(t)).then(function (c) {
              if (cliente.value.trim() !== t) return; // já digitou outra coisa
              var lista = c.clientes || [];
              var botaoNovo = h("button", { type: "button", class: "sugestao novo", onclick: cadastrarNovo }, [h("b", { texto: "+ Cadastrar cliente novo" })]);
              P.trocar(sugestoes, (lista.length ? lista.map(function (x) {
                return h("button", { type: "button", class: "sugestao", onclick: function () {
                  cliEscolhido = x;
                  cliente.value = x.nome;
                  avisoCliente("Cliente da carteira" + (x.final ? " · WhatsApp final " + x.final : "") + ". A compra fica na ficha dele.");
                } }, [h("b", { texto: x.nome }), x.final ? h("span", { texto: " · final " + x.final }) : null]);
              }) : [h("p", { class: "nota p", texto: "Nenhum cliente com esse nome ou telefone na carteira." })]).concat([botaoNovo]));
            }).catch(function () { P.limpar(sugestoes); });
          }, 250);
        });
      }
      // Enter não pode fechar a janela com o que a pessoa digitou
      [cliente, novoTel].forEach(function (x) { x.addEventListener("keydown", function (e) { if (e.key === "Enter") e.preventDefault(); }); });
      P.janela({
        titulo: opcoes.titulo || "Vender produto",
        validar: function () {
          var pv = escolhido();
          if (pv && pv.variavel) {
            if (!pegou.value.trim() || !vendeu.value.trim()) return "Informe por quanto você pegou e por quanto vendeu.";
            if (numero(pegou.value) == null || numero(vendeu.value) == null) return "Use só números nos valores, ex.: 1500,00";
          }
          if (ctx.dono) {
            var nomeCli = cliente.value.trim(), tel = novoTel.value.replace(/\D/g, "");
            if (cliNovo && nomeCli.length < 2) return "Escreva o nome do cliente novo.";
            if (cliNovo && tel && (tel.length < 10 || tel.length > 13)) return "Confira o WhatsApp: DDD e número.";
            if (!cliNovo && nomeCli && !cliEscolhido) return "Escolha o cliente na lista, ou apague o nome para vender sem cliente.";
          }
          if (ctx.dono && (!dataVenda.value || dataVenda.value > P.hoje() || dataVenda.value < maisAntiga)) return "Escolha a data da venda: hoje ou até 60 dias atrás.";
          return forma.value ? "" : "Escolha a forma de pagamento.";
        },
        conteudo: h("div", { class: "grade" }, [
          // Só uma prótese cadastrada: não há o que escolher, então mostra o nome em vez da lista
          opcoes.soVariaveis && ativos.length === 1 ? h("p", { class: "nota p", texto: "Produto: " + ativos[0].nome }) : h("label", { class: "campo" }, ["Produto", sel]),
          caixaValores,
          caixaQtd,
          ctx.dono ? h("label", { class: "campo" }, ["Cliente (opcional)", cliente]) : null,
          ctx.dono && ctx.equipe && ctx.equipe.length ? h("label", { class: "campo" }, ["Quem vendeu (opcional)", vendedor]) : null,
          ctx.dono ? sugestoes : null,
          ctx.dono ? novoBox : null,
          h("label", { class: "campo" }, ["Forma de pagamento", forma]),
          ctx.dono ? h("label", { class: "campo" }, ["Data da venda", dataVenda]) : null,
          ctx.dono ? h("p", { class: "nota p", texto: "Deixe hoje, a não ser que a venda tenha sido em outro dia: aí o dinheiro entra no caixa e no Financeiro daquele dia." }) : null,
          // Os números de hoje: a prótese fica separada dos demais produtos (só o dono vê o que foi da prótese)
          !opcoes.soVariaveis && j.hoje && j.hoje.unidades ? h("p", { class: "nota p", texto: "Hoje: " + j.hoje.unidades + " vendido(s), " + P.brl(j.hoje.bruto) + "." }) : null,
          j.hojeProtese && j.hojeProtese.unidades ? h("p", { class: "nota p", texto: (opcoes.soVariaveis ? "Hoje: " : "Prótese hoje: ") + j.hojeProtese.unidades + " vendida(s), " + P.brl(j.hojeProtese.vendido) + "." }) : null,
        ]),
        acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Registrar venda", classe: "principal", valor: "ok" }],
      }).then(function (r) {
        if (r.valor !== "ok") return;
        var p = escolhido();
        var corpo = { acao: "vender", id: sel.value, quantidade: p && p.variavel ? 1 : Number(qtd.value) || 1, forma_pagamento: forma.value };
        if (p && p.variavel) { corpo.custo = pegou.value.trim(); corpo.preco = vendeu.value.trim(); }
        if (cliEscolhido) corpo.clienteId = cliEscolhido.id;
        if (ctx.dono && vendedor.value) corpo.profissionalId = vendedor.value;
        if (ctx.dono && dataVenda.value && dataVenda.value !== P.hoje()) corpo.dia = dataVenda.value;
        var paraQuem = ctx.dono ? (cliNovo ? cliente.value.trim() : cliEscolhido ? cliEscolhido.nome : "") : "";
        var vender = function () {
          P.api("/api/equipe?area=produtos", { corpo: corpo }).then(function (x) {
            var lucro = x.lucro == null ? "" : (x.lucro >= 0 ? " Lucro de " : " Prejuízo de ") + P.brl(Math.abs(x.lucro)) + ".";
            P.toast("Venda registrada" + (p ? ": " + p.nome : "") + (paraQuem ? " para " + paraQuem + (cliNovo ? " (cliente novo)" : "") : "") + "." + (x.dia && x.dia !== P.hoje() ? " Data da venda: " + P.dataBr(x.dia) + "." : "") + lucro + (x.baixo ? (ctx.dono ? " Estoque baixo: hora de repor." : " Estoque baixo: avise o dono.") : ""), "ok");
            if (ctx.recarregar) ctx.recarregar();
            if (opcoes.aoVender) opcoes.aoVender(x);
          }).catch(function (e) { P.toast(e.message, "erro"); });
        };
        if (!cliNovo) { vender(); return; }
        // Cliente novo: primeiro entra na carteira, depois a venda vai para a ficha dele
        P.api("/api/equipe?area=clientes", { corpo: { acao: "salvar", nome: paraQuem, telefone: novoTel.value.trim() } })
          .then(function (c) { corpo.clienteId = c.cliente.id; vender(); })
          .catch(function (e) { P.toast(e.message + " Busque pelo final do telefone para escolher quem já está na carteira.", "erro"); });
      });
    }).catch(function (e) { P.toast(e.message, "erro"); });
  }

  // ---------- mandar horários livres pelo WhatsApp ----------
  // Pedido dos donos: ao passar a agenda para o cliente, escolher QUAIS horários mandar.
  // ctx.slug + ctx.equipe (dono) ou ctx.eu (barbeiro); o: { profissionalId, cliente, telefone, duracao, servico, dia }
  var DURACOES = [20, 30, 40, 50, 60, 90, 120];
  function listaHoras(hs) { return hs.length < 2 ? hs.join("") : hs.slice(0, -1).join(", ") + " e " + hs[hs.length - 1]; }
  function oferecerHorarios(ctx, o) {
    o = o || {};
    var equipe = ctx.equipe && ctx.equipe.length ? ctx.equipe : ctx.eu ? [ctx.eu] : [];
    if (!ctx.slug || !equipe.length) { P.toast("Ainda não dá para mandar horários: a agenda da equipe não carregou.", "erro"); return; }
    var est = {
      prof: equipe.some(function (e) { return e.id === o.profissionalId; }) ? o.profissionalId : equipe[0].id,
      duracao: DURACOES.indexOf(Number(o.duracao)) > -1 ? Number(o.duracao) : 30,
      dia: "", dias: [], horas: [], escolhidas: [],
    };
    var selProf = h("select", { "aria-label": "Barbeiro" }, equipe.map(function (e) { var op = h("option", { value: e.id, texto: e.nome }); if (e.id === est.prof) op.selected = true; return op; }));
    var selDur = h("select", { "aria-label": "Duração" }, DURACOES.map(function (m) { var op = h("option", { value: String(m), texto: m + " min" }); if (m === est.duracao) op.selected = true; return op; }));
    var caixaDias = h("div", { class: "segmentos" });
    var caixaHoras = h("div", { class: "linha", style: "flex-wrap:wrap" });
    var previa = h("p", { class: "obs", style: "white-space:pre-line" });
    function nomeProf() { var e = equipe.filter(function (x) { return x.id === est.prof; })[0]; return e ? e.nome : ""; }
    function texto() {
      var hs = est.escolhidas.slice().sort();
      if (!hs.length) return "";
      var ola = o.cliente ? "Olá, " + P.primeiroNome(o.cliente) + "! " : "Olá! ";
      var dia = P.dataLonga(est.dia).replace(/^Hoje, /, "hoje, ").replace(/^Amanhã, /, "amanhã, ");
      // O link leva o dia e os horários escolhidos: no site, o cliente escolhe só entre eles
      var link = location.origin + "/" + ctx.slug + "?barbeiro=" + encodeURIComponent(est.prof) + "&dia=" + est.dia + "&horas=" + hs.map(function (x) { return x.replace(":", ""); }).join("-") + (o.servico ? "&servico=" + encodeURIComponent(o.servico) : "");
      return ola + "Tenho " + (hs.length === 1 ? "este horário livre" : "estes horários livres") + " na " + (ctx.barbearia || "barbearia") + " " + (/^(hoje|amanhã)/.test(dia) ? "" : "na ") + dia + ", com " + nomeProf() + ":\n" +
        hs.map(function (x) { return "• " + x; }).join("\n") + (o.servico ? "\n(" + o.servico + ")" : "") +
        "\n\nQual fica melhor? É só responder aqui ou marcar um deles pelo link: " + link;
    }
    function desenharPrevia() { var t = texto(); previa.textContent = t || "Toque nos horários que você quer oferecer."; }
    function desenharHoras() {
      if (!est.dia) { P.trocar(caixaHoras, h("p", { class: "nota p", texto: "Nenhum dia com agenda publicada nos próximos 30 dias." })); desenharPrevia(); return; }
      if (est.horas === null) { P.trocar(caixaHoras, h("div", { class: "esqueleto" })); return; }
      if (!est.horas.length) { P.trocar(caixaHoras, h("p", { class: "nota p", texto: "Sem horário livre de " + est.duracao + " min neste dia. Escolha outro dia ou outra duração." })); desenharPrevia(); return; }
      P.trocar(caixaHoras, est.horas.map(function (x) {
        var marcado = est.escolhidas.indexOf(x) > -1;
        var b = h("button", { type: "button", class: "botao p" + (marcado ? " principal" : ""), "aria-pressed": marcado ? "true" : "false", texto: x });
        b.onclick = function () { var i = est.escolhidas.indexOf(x); if (i > -1) est.escolhidas.splice(i, 1); else est.escolhidas.push(x); desenharHoras(); };
        return b;
      }));
      desenharPrevia();
    }
    function carregarHoras() {
      est.escolhidas = []; est.horas = null; desenharHoras();
      if (!est.dia) return;
      var q = "?slug=" + encodeURIComponent(ctx.slug) + "&profissional=" + encodeURIComponent(est.prof) + "&dia=" + est.dia + "&duracao=" + est.duracao;
      fetch("/api/horarios" + q).then(function (r) { return r.json(); }).then(function (j) { est.horas = j.horarios || []; desenharHoras(); })
        .catch(function () { est.horas = []; desenharHoras(); P.toast("Não consegui ver os horários livres.", "erro"); });
    }
    function desenharDias() {
      P.trocar(caixaDias, est.dias.slice(0, 10).map(function (d) {
        var b = h("button", { type: "button", class: "botao p" + (d === est.dia ? " principal" : ""), "aria-pressed": d === est.dia ? "true" : "false", texto: d === P.hoje() ? "Hoje" : d === P.somaDias(P.hoje(), 1) ? "Amanhã" : P.diaCurto(d) });
        b.onclick = function () { est.dia = d; desenharDias(); carregarHoras(); };
        return b;
      }));
    }
    function carregarDias() {
      P.trocar(caixaDias, h("div", { class: "esqueleto" }));
      fetch("/api/horarios?slug=" + encodeURIComponent(ctx.slug) + "&profissional=" + encodeURIComponent(est.prof) + "&dias=1").then(function (r) { return r.json(); }).then(function (j) {
        est.dias = j.dias || [];
        est.dia = est.dias.indexOf(est.dia || o.dia) > -1 ? (est.dia || o.dia) : est.dias[0] || "";
        desenharDias(); carregarHoras();
      }).catch(function () { est.dias = []; est.dia = ""; desenharDias(); desenharHoras(); });
    }
    selProf.onchange = function () { est.prof = selProf.value; carregarDias(); };
    selDur.onchange = function () { est.duracao = Number(selDur.value); carregarHoras(); };
    P.janela({
      titulo: o.cliente ? "Horários para " + P.primeiroNome(o.cliente) : "Mandar horários livres",
      conteudo: h("div", { class: "grade" }, [
        h("div", { class: "linha" }, [equipe.length > 1 ? h("label", { class: "campo", style: "flex:1;min-width:140px" }, ["Barbeiro", selProf]) : null, h("label", { class: "campo", style: "flex:1;min-width:110px" }, ["Duração", selDur])]),
        h("div", { class: "campo" }, [h("span", { texto: "Dia" }), caixaDias]),
        h("div", { class: "campo" }, [h("span", { texto: "Horários que vão na mensagem" }), caixaHoras]),
        previa,
      ]),
      acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Abrir WhatsApp", classe: "whats", valor: "ok" }],
      validar: function (v) { return v === "ok" && !est.escolhidas.length ? "Toque em pelo menos um horário." : ""; },
    }).then(function (r) { if (r.valor === "ok") P.abrirWhats(texto(), o.telefone || ""); });
    carregarDias();
  }

  function decidir(p, status, ctx, botao) {
    var vai = status === "recusado" ? P.confirmar("Recusar pedido?", "O horário das " + P.hm(p.horario) + " volta a ficar livre no site.", "Recusar", true) : Promise.resolve(true);
    vai.then(function (ok) {
      if (!ok) return;
      return P.acao(botao, P.api("/api/pedido", { metodo: "PATCH", corpo: { id: p.id, status: status } }))
        .then(function (r) {
          // Marcação com vários serviços (fase 38): os outros serviços do mesmo pedido vão junto
          var junto = r.grupo ? " Junto: mais " + r.grupo + (r.grupo === 1 ? " serviço" : " serviços") + " da mesma marcação." : "";
          P.toast((status === "confirmado" ? "Pedido confirmado." : "Pedido recusado.") + junto, "ok");
          ctx.recarregar();
          return oferecerWhats(status, Object.assign({}, p, r.pedido || {}), ctx, status === "confirmado" ? "Confirmado!" : "Recusado");
        })
        .catch(function (e) { erro(e); ctx.recarregar(); });
    });
  }

  // Realizado: um toque na forma de pagamento e encerra. Do clube sem valor extra já está pago na mensalidade.
  // Realizado: pergunta a forma de pagamento e mostra o valor de sempre (o do horário ou, sem ele, o preço cadastrado
  // do serviço). Se o cliente pagou outro valor (a prótese, por exemplo, pode variar), quem atende toca em "Mudar valor"
  // e informa ali mesmo, sem precisar abrir o "Valor" depois (pedido do Tiago, 02/12).
  // Devolve a promessa (termina depois de gravar ou de desistir): a aba Caixa pergunta um serviço depois do outro.
  function realizado(p, ctx, botao) {
    if (p.clube_assinante_id && !Number(p.valor)) return encerrar(p, { status: "realizado" }, ctx, botao);
    var cadastrado = (ctx.servicos || []).filter(function (s) { return s.nome === p.servico; })[0];
    var padrao = p.valor != null ? p.valor : cadastrado && cadastrado.preco != null ? cadastrado.preco : null;
    return P.perguntarForma("Como o cliente pagou?", p.servico, { valor: padrao, gorjeta: p.gorjeta }).then(function (r) {
      if (!r) return;
      var corpo = { status: "realizado", forma_pagamento: r.forma };
      if (r.valor !== undefined) corpo.valor = r.valor;
      if (r.gorjeta !== undefined) corpo.gorjeta = r.gorjeta;
      return encerrar(p, corpo, ctx, botao);
    });
  }

  function encerrar(p, corpo, ctx, botao) {
    return P.acao(botao, P.api("/api/pedido", { metodo: "PATCH", corpo: Object.assign({ id: p.id }, corpo) }))
      .then(function (res) {
        var v = res && res.pedido && res.pedido.valor;
        var detalhe = [v != null ? P.brl(v) : "", corpo.forma_pagamento ? P.formaNome(corpo.forma_pagamento) : ""].filter(Boolean).join(" no ");
        var gorjeta = res && res.pedido && Number(res.pedido.gorjeta);
        if (gorjeta) detalhe += (detalhe ? ", " : "") + "gorjeta " + P.brl(gorjeta);
        // Tirou da conta o que estava contado como Realizado: um toque em Desfazer (por alguns segundos) devolve como era, com a
        // forma de pagamento e a gorjeta que tinha (pedido do Tiago, 15/12: marcou o atendimento errado)
        var desfazer = corpo.status === "nao_realizado" && p.status === "realizado"
          ? { texto: "Desfazer", acao: function () { voltarParaRealizado(p, ctx, null, { forma_pagamento: p.forma_pagamento, gorjeta: p.gorjeta }); } }
          : undefined;
        P.toast(corpo.status === "realizado" ? "Atendimento realizado" + (detalhe ? " (" + detalhe + ")" : "") + ". Valor lançado no financeiro." : "Registrado como não realizado.", "ok", desfazer);
        ctx.recarregar();
      })
      .catch(function (e) { erro(e); ctx.recarregar(); });
  }

  // Desfazer o "Não realizado" (pedido do Tiago, 15/12): marcou sem querer. O atendimento volta a ser Realizado, com o valor que
  // ficou gravado e a comissão de sempre. Não pergunta nada: a forma de pagamento volta em branco ("Sem forma") e o Ajustar muda
  // depois; só o Desfazer logo depois de marcar devolve a que o atendimento tinha (anterior). Com o caixa do dia fechado, o servidor
  // pede para reabrir. Devolve a promessa (termina depois de gravar).
  function voltarParaRealizado(p, ctx, botao, anterior) {
    var corpo = { id: p.id, status: "realizado" };
    if (anterior && anterior.forma_pagamento) corpo.forma_pagamento = anterior.forma_pagamento;
    if (anterior && Number(anterior.gorjeta)) corpo.gorjeta = anterior.gorjeta;
    return P.acao(botao, P.api("/api/pedido", { metodo: "PATCH", corpo: corpo }))
      .then(function () {
        var quem = [P.hm(p.horario), p.cliente].filter(Boolean).join(" · ");
        P.toast("Voltou para Realizado" + (quem ? ": " + quem : "") + "." + (corpo.forma_pagamento || p.clube_assinante_id ? "" : " Sem forma de pagamento: toque em Ajustar."), "ok");
        ctx.recarregar();
      })
      .catch(function (e) { erro(e); ctx.recarregar(); });
  }

  function naoRealizado(p, ctx) {
    var escolha = h("div", { class: "menu" }, [
      h("label", { class: "chave" }, [h("input", { type: "radio", name: "motivo", value: "cliente_nao_apareceu", checked: true }), "Cliente não apareceu"]),
      h("label", { class: "chave" }, [h("input", { type: "radio", name: "motivo", value: "reagendado" }), "Foi reagendado"]),
    ]);
    // Qual atendimento é (a aba Caixa abre esta janela de uma lista) e, se já estava contado como Realizado (o marcado conta
    // como Realizado, pedido do Tiago, 15/12), o que muda
    var quem = [P.hm(p.horario), p.cliente, p.servico].filter(Boolean).join(" · ");
    var conteudo = h("div", { class: "grade" }, [
      quem ? h("p", { class: "nota", texto: quem }) : null,
      p.status === "realizado" ? h("p", { class: "nota", texto: "Este atendimento estava contado como Realizado. Ao registrar, ele sai da conta do caixa e do Financeiro." }) : null,
      escolha,
    ]);
    P.janela({ titulo: "Por que não foi realizado?", conteudo: conteudo, acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Registrar", classe: "principal", valor: "ok" }] }).then(function (r) {
      if (r.valor !== "ok") return;
      var m = r.form.querySelector("input[name=motivo]:checked");
      encerrar(p, { status: "nao_realizado", motivo: m ? m.value : "cliente_nao_apareceu" }, ctx);
    });
  }

  function cancelar(p, ctx) {
    var texto = p.cliente + " · " + P.dataLonga(p.dia) + " às " + P.hm(p.horario) + ". O horário volta a ficar livre no site.";
    // Horário que se repete (fase 36): o dono escolhe cancelar só este dia ou também os próximos
    var pergunta = p.serie_id && ctx.dono
      ? P.janela({
        titulo: "Cancelar horário que se repete",
        conteudo: h("p", { class: "nota", texto: texto + " Este horário se repete: cancelar só este dia ou também os próximos?" }),
        acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Só este dia", classe: "perigo", valor: "este" }, { texto: "Este e os próximos", classe: "perigo", valor: "proximos" }],
      }).then(function (r) { return r.valor === "este" || r.valor === "proximos" ? r.valor : null; })
      : P.confirmar("Cancelar este horário?", texto, "Cancelar horário", true).then(function (ok) { return ok ? "este" : null; });
    pergunta.then(function (escolha) {
      if (!escolha) return;
      var corpo = { acao: "cancelar", id: p.id };
      if (escolha === "proximos") corpo.serie = "proximos";
      P.api("/api/pedido", { corpo: corpo })
        .then(function (res) {
          P.toast(res && res.cancelados > 1 ? res.cancelados + " horários cancelados: este e os próximos." : "Horário cancelado.", "ok");
          ctx.recarregar();
          // Lista de espera (fase 39): depois do aviso ao cliente, quem da lista cabe no horário que vagou, na ordem
          return oferecerWhats("cancelado", p, ctx, "Cancelado").then(function () {
            if (res && res.espera && res.espera.length && window.Espera) return window.Espera.oferecerVaga(p, res.espera, ctx);
          });
        })
        .catch(erro);
    });
  }

  function editarValor(p, ctx) {
    var campo = h("input", { name: "valor", inputmode: "decimal", placeholder: "Ex.: 40,00", value: p.valor == null ? "" : String(p.valor).replace(".", ",") });
    // Realizado: dá para corrigir a forma de pagamento escolhida
    var forma = p.status === "realizado" ? h("select", { "aria-label": "Forma de pagamento" }, [h("option", { value: "", texto: "Não informada" })].concat(P.FORMAS_ATENDIMENTO.map(function (f) { var o = h("option", { value: f[0], texto: f[1] }); if (p.forma_pagamento === f[0]) o.selected = true; return o; }))) : null;
    P.janela({
      titulo: "Valor do atendimento",
      conteudo: h("div", { class: "grade" }, [h("label", { class: "campo" }, ["Valor em R$ (deixe vazio para tirar)", campo]), forma ? h("label", { class: "campo" }, ["Forma de pagamento", forma]) : null, h("p", { class: "nota p", texto: "Use para desconto ou serviço extra. O valor entra no financeiro quando o atendimento é realizado." })]),
      acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Salvar", classe: "principal", valor: "ok" }],
      validar: function () { var v = campo.value.trim(); return v && !/^\d{1,6}([.,]\d{1,2})?$/.test(v.replace(/\./g, "").replace(/^R\$\s*/, "")) ? "Use só números, ex.: 40,00" : ""; },
    }).then(function (r) {
      if (r.valor !== "ok") return;
      var corpo = { id: p.id, valor: campo.value.trim() };
      if (forma) corpo.forma_pagamento = forma.value;
      P.api("/api/pedido", { metodo: "PATCH", corpo: corpo }).then(function () { P.toast(forma ? "Valor e pagamento atualizados." : "Valor atualizado.", "ok"); ctx.recarregar(); }).catch(erro);
    });
  }

  function remarcar(p, ctx) {
    var dia = h("input", { type: "date", name: "dia", value: p.dia < P.hoje() ? P.hoje() : p.dia, min: P.hoje(), required: true });
    var hora = h("input", { type: "time", name: "hora", value: P.hm(p.horario), step: 300, required: true });
    var dur = h("input", { type: "number", name: "duracao", min: 5, max: 240, step: 5, value: p.duracao_min || 30 });
    var avisar = h("input", { type: "checkbox", checked: true });
    var zap = h("input", { type: "checkbox", checked: true });
    var prof = ctx.dono && ctx.equipe && ctx.equipe.length > 1
      ? h("select", { name: "prof" }, ctx.equipe.map(function (e) { var o = h("option", { value: e.id, texto: e.nome }); if (e.id === p.profissional_id) o.selected = true; return o; }))
      : null;
    // Horário que se repete (fase 36): o dono escolhe mudar só este dia ou também os próximos
    var proximos = h("input", { type: "radio", name: "alcance", value: "proximos" });
    var alcance = p.serie_id && ctx.dono ? h("fieldset", { class: "campo-grupo" }, [
      h("legend", { texto: "Este horário se repete. Mudar:" }),
      h("label", { class: "check-linha" }, [h("input", { type: "radio", name: "alcance", value: "este", checked: true }), "Só este dia"]),
      h("label", { class: "check-linha" }, [proximos, "Este e os próximos (mesmo horário, barbeiro e duração)"]),
    ]) : null;
    P.janela({
      titulo: "Remarcar " + P.primeiroNome(p.cliente),
      conteudo: h("div", { class: "grade" }, [
        h("p", { class: "nota", texto: p.servico + " · agora: " + P.dataLonga(p.dia) + " às " + P.hm(p.horario) }),
        alcance,
        h("div", { class: "grade d2" }, [h("label", { class: "campo" }, ["Novo dia", dia]), h("label", { class: "campo" }, ["Novo horário", hora])]),
        h("div", { class: "grade d2" }, [h("label", { class: "campo" }, ["Duração (min)", dur]), prof ? h("label", { class: "campo" }, ["Barbeiro", prof]) : null]),
        h("label", { class: "check-linha" }, [avisar, "Avisar o cliente no celular (se ele ligou os avisos da barbearia)"]),
        h("label", { class: "check-linha" }, [zap, telefoneDe(p) ? "Mandar também no WhatsApp (abre a conversa com a mensagem pronta)" : "Mandar também no WhatsApp (sem número no cadastro: você escolhe a conversa)"]),
        h("p", { class: "nota p", texto: "O cliente recebe o novo horário com \"Aceito\" e \"Não posso\". A resposta aparece aqui na agenda." }),
      ]),
      acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Remarcar", classe: "principal", valor: "ok" }],
      validar: function () { return !dia.value || !hora.value ? "Escolha o dia e o horário." : ""; },
    }).then(function (r) {
      if (r.valor !== "ok") return;
      var corpo = { acao: "remarcar", id: p.id, dia: dia.value, horario: hora.value, duracao: Number(dur.value) || p.duracao_min || 30, avisar: avisar.checked, whatsapp: zap.checked };
      if (prof) corpo.profissionalId = prof.value;
      if (alcance && proximos.checked) corpo.serie = "proximos";
      // Horário ocupado: o dono pode confirmar e deixar os dois no mesmo horário (fase 34)
      var mandar = function () { P.api("/api/pedido", { corpo: corpo })
        .then(function (res) {
          var s = res.serie;
          var daSerie = s ? " " + s.mudados + (s.mudados === 1 ? " horário mudou" : " horários mudaram") + (s.naoMudaram.length ? "; ficaram como estavam (horário ocupado): " + s.naoMudaram.map(function (x) { return P.dataBr(x.dia); }).join(", ") : "") + "." : "";
          P.toast("Remarcado para " + P.dataLonga(dia.value) + " às " + hora.value + "." + daSerie + (res.avisados ? " Cliente avisado no celular." : ""), s && s.naoMudaram.length ? "erro" : "ok");
          ctx.recarregar();
          var novo = Object.assign({}, p, res.pedido || {}, { dia: dia.value, horario: hora.value });
          var extra = { link: res.link ? location.origin + res.link : "", era: P.horarioAnterior(p, dia.value) };
          if (!zap.checked) return;
          // A janela do WhatsApp abre sempre, mesmo quando o aviso chegou no celular: sem o WhatsApp automático
          // (Premium), é por ela que o cliente recebe a mensagem com o link para aceitar ou recusar
          return oferecerWhats("remarcado", novo, ctx, res.avisados ? "Avisado no celular. Mandar no WhatsApp também?" : "Mandar a mudança no WhatsApp", extra);
        })
        .catch(function (e) { P.sobrepor(e, function () { corpo.sobrepor = true; mandar(); }, erro); }); };
      mandar();
    });
  }

  // Tempo de cada serviço (fase 36): o mesmo do site da barbearia (bio-config), lido uma vez por tela.
  // Chave: o nome do serviço em minúsculas; vale só de 5 a 240 minutos, como no site.
  var temposDoSite = {};
  function temposDosServicos(slug) {
    if (!slug) return Promise.resolve({});
    if (!temposDoSite[slug]) {
      temposDoSite[slug] = fetch("/" + encodeURIComponent(slug), { credentials: "omit" })
        .then(function (r) { return r.ok ? r.text() : ""; })
        .then(function (html) {
          var el = new DOMParser().parseFromString(html, "text/html").getElementById("bio-config");
          var cfg = el ? JSON.parse(el.textContent) : {};
          var mapa = {};
          // Os serviços com tempo ficam na agenda do site (o mesmo que o cliente vê ao marcar)
          ((cfg.agenda && cfg.agenda.servicos) || cfg.servicos || []).forEach(function (s) {
            var m = parseInt(String((s && s.duracao) || ""), 10);
            if (s && s.nome && m >= 5 && m <= 240) mapa[String(s.nome).trim().toLowerCase()] = m;
          });
          return mapa;
        })
        .catch(function () { return {}; });
    }
    return temposDoSite[slug];
  }
  // "10:40" + 40 min -> "11:20" (sem horário, fica sem horário)
  function horaMais(hhmm, min) {
    if (!/^\d{2}:\d{2}/.test(String(hhmm || ""))) return "";
    var t = P.min(hhmm) + (Number(min) || 0);
    return String(Math.floor(t / 60) % 24).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");
  }
  var REPETIR = [["", "Não repete"], ["7", "Toda semana"], ["14", "A cada 15 dias"], ["21", "A cada 3 semanas"], ["28", "A cada 4 semanas (1 vez por mês)"]];
  // Tempo de cada serviço no site (fase 36), pelo nome sem diferença de maiúsculas
  function chaveServico(nome) { return String(nome || "").trim().toLowerCase(); }
  // Duração num select: tempo fora da lista (35, 160 min) entra nela
  function usarDuracao(sel, m) {
    m = Number(m) || 30;
    if (!sel.querySelector('option[value="' + m + '"]')) {
      var depois = Array.prototype.filter.call(sel.options, function (o) { return Number(o.value) > m; })[0];
      sel.insertBefore(h("option", { value: m, texto: P.duracao(m) }), depois || null);
    }
    sel.value = String(m);
  }

  // Marcar pelo painel, na mesma janela, de dois jeitos (modo):
  // - "agendar" (pedido do Tiago, 02/12): o dono ou o barbeiro marca o horário para o cliente, pelo telefone, pelo
  //   WhatsApp ou no balcão para outro dia. Já entra confirmado, mostra os horários livres do barbeiro (os mesmos
  //   do site) e, no fim, oferece mandar a confirmação para o cliente pelo WhatsApp;
  // - "encaixe": o cliente chegou sem horário (fica como Encaixe na agenda, sem mensagem para o cliente);
  // - "fora" (pedido do Tiago, 03/12): pela aba Caixa, o atendimento que foi feito e ficou de fora da agenda. É o encaixe,
  //   mas no dia do caixa (sem o campo Dia), sem horário sugerido e sem repetir; quem abriu pergunta depois como o cliente pagou.
  // Vários serviços de uma vez (fase 37): cada linha diz para quem é (o próprio cliente, filho ou filha, parente
  // ou outra pessoa), o serviço, o barbeiro, o horário e o tempo. O cliente da marcação é quem recebe os avisos.
  // padrao (opcional): { dia, horario, profissionalId, servico, duracao, cliente, clienteId, telefone, aoRegistrar(res, itens) }
  var PARA = [["", "O próprio cliente"], ["filho", "Filho ou filha"], ["parente", "Parente"], ["outro", "Outra pessoa"]];
  var MAX_LINHAS = 6;
  function marcar(ctx, padrao, modo) {
    padrao = padrao || {};
    var agendar = modo === "agendar", fora = modo === "fora";
    var oQue = agendar ? "O horário" : fora ? "O atendimento" : "O encaixe";
    if (!ctx.servicos || !ctx.servicos.length) {
      P.janela({ titulo: "Cadastre os serviços primeiro", conteudo: h("p", { class: "nota", texto: ctx.dono ? "Os serviços e preços são cadastrados no Financeiro. Depois disso, dá para agendar e registrar encaixes pelo painel." : "O dono ainda não cadastrou os serviços e preços. Peça para ele cadastrar no Financeiro." }), acoes: [{ texto: "Entendi", classe: "principal", valor: "ok" }] });
      return;
    }
    var agora = P.agoraMin(), arred = Math.ceil(agora / 5) * 5;
    var cliente = h("input", { name: "cliente", maxlength: 80, autocomplete: "off", placeholder: ctx.dono ? "Nome ou final do telefone" : "Nome do cliente", required: true });
    // Dono: busca na carteira pelo nome ou pelo final do telefone; escolhido, o encaixe fica na ficha do cliente
    var escolhido = null, sugestoes = h("div", { class: "sugestoes" }), espera = null;
    // Cliente novo (não achou na carteira): cadastra ali mesmo, com o WhatsApp, e o encaixe já fica na ficha dele
    var novo = false;
    var novoTel = h("input", { type: "tel", inputmode: "tel", maxlength: 20, autocomplete: "off", placeholder: "(81) 99999-9999" });
    var novoBox = h("div", { class: "grade" }, [
      h("label", { class: "campo" }, ["WhatsApp do cliente novo (opcional)", novoTel]),
      h("p", { class: "nota p", texto: "Ele entra na carteira de clientes com o nome e o WhatsApp, e " + (agendar ? "este horário" : fora ? "este atendimento" : "este encaixe") + " já fica na ficha dele." }),
    ]);
    novoBox.hidden = true;
    // Agendar sem cadastro (pedido da Dom Manolo, 02/12): quem ligou ou passou no balcão entra só na agenda, com o nome. O
    // WhatsApp é opcional e serve só para mandar a confirmação agora: sem cadastro não há onde guardar o número.
    var semTel = h("input", { type: "tel", inputmode: "tel", maxlength: 20, autocomplete: "off", placeholder: "(81) 99999-9999" });
    var semAviso = h("p", { class: "nota p" });
    var semBox = h("div", { class: "grade" }, [h("label", { class: "campo" }, ["WhatsApp do cliente (opcional)", semTel]), semAviso]);
    function zapSem() { var d = semTel.value.replace(/\D/g, ""); return d.length > 11 && d.indexOf("55") === 0 ? d.slice(2) : d; }
    // Só o nome: nem escolheu alguém da carteira nem pediu para cadastrar (o encaixe não manda aviso, então não pergunta)
    function semCadastro() { return agendar && !escolhido && !novo; }
    function atualizarSem() {
      semBox.hidden = !semCadastro();
      semAviso.textContent = zapSem()
        ? "Sem cadastro: entra só na agenda, não na carteira de clientes. O número serve só para mandar a confirmação agora e não fica guardado."
        : "Sem cadastro: entra só na agenda, não na carteira de clientes. Sem o WhatsApp, o cliente não recebe aviso do horário: avise por outro meio ou preencha o número.";
    }
    semTel.addEventListener("input", atualizarSem);
    function cadastrarNovo() {
      var t = cliente.value.trim();
      novo = true;
      escolhido = null;
      atualizarSem();
      // Digitou o telefone na busca: ele vai para o campo do WhatsApp e o nome fica para escrever
      if (/^[\d\s().+-]+$/.test(t)) { novoTel.value = t; cliente.value = ""; }
      novoBox.hidden = false;
      P.trocar(sugestoes, h("p", { class: "nota p", texto: "Cliente novo: escreva o nome e, se tiver, o WhatsApp." }));
      (cliente.value ? novoTel : cliente).focus();
    }
    if (ctx.dono) cliente.addEventListener("input", function () {
      if (novo) return;
      if (escolhido && cliente.value !== escolhido.nome) escolhido = null;
      atualizarSem();
      clearTimeout(espera);
      var t = cliente.value.trim();
      if (escolhido || (t.length < 2 && t.replace(/\D/g, "").length < 3)) { P.limpar(sugestoes); return; }
      espera = setTimeout(function () {
        P.api("/api/equipe?area=clientes&busca=" + encodeURIComponent(t)).then(function (j) {
          if (cliente.value.trim() !== t) return; // já digitou outra coisa
          var lista = j.clientes || [];
          var botaoNovo = h("button", { type: "button", class: "sugestao novo", onclick: cadastrarNovo }, [h("b", { texto: "+ Cadastrar cliente novo" })]);
          P.trocar(sugestoes, (lista.length ? lista.map(function (c) {
            return h("button", { type: "button", class: "sugestao", onclick: function () {
              escolhido = c;
              atualizarSem();
              cliente.value = c.nome;
              P.trocar(sugestoes, h("p", { class: "nota p", texto: "Cliente da carteira" + (c.final ? " · WhatsApp final " + c.final : "") + ". " + oQue + " fica na ficha dele." }));
            } }, [h("b", { texto: c.nome }), c.final ? h("span", { texto: " · final " + c.final }) : null]);
          }) : [h("p", { class: "nota p", texto: "Nenhum cliente com esse nome ou telefone na carteira. Dá para " + (agendar ? "agendar" : fora ? "registrar o atendimento" : "registrar o encaixe") + " só com o nome, sem cadastrar." })]).concat([botaoNovo]));
        }).catch(function () { P.limpar(sugestoes); });
      }, 250);
    });
    // Vindo da lista de espera (fase 39): o cliente já vem preenchido (e ligado à ficha, se tiver).
    // Sem ficha e com WhatsApp: entra na carteira como cliente novo, com o número que deixou na lista.
    if (padrao.cliente) {
      cliente.value = padrao.cliente;
      if (padrao.clienteId) {
        escolhido = { id: padrao.clienteId, nome: padrao.cliente };
        P.trocar(sugestoes, h("p", { class: "nota p", texto: "Cliente da carteira. " + oQue + " fica na ficha dele." }));
      } else if (padrao.telefone && ctx.dono) {
        novo = true;
        novoTel.value = padrao.telefone;
        novoBox.hidden = false;
        P.trocar(sugestoes, h("p", { class: "nota p", texto: "Cliente novo: entra na carteira com o WhatsApp que deixou na lista de espera." }));
      }
    }
    atualizarSem();
    // Agendar não volta no tempo: dia que passou (a agenda aberta num dia antigo) começa em hoje
    var diaInicial = padrao.dia || P.hoje();
    if (agendar && diaInicial < P.hoje()) diaInicial = P.hoje();
    var dia = h("input", { type: "date", name: "dia", value: diaInicial });
    if (agendar) dia.min = P.hoje();
    var equipe = ctx.equipe || [];
    // Tempo de cada serviço no site (fase 36): vale para todas as linhas
    var tempos = {};
    function tempoDoServico(l) { var m = tempos[chaveServico(l.servico.value)]; if (m) usarDuracao(l.dur, m); }

    // ---------- linhas: um serviço cada ----------
    var linhas = [], caixaLinhas = h("div", { class: "enc-linhas" });
    var adicionar = h("button", { type: "button", class: "botao" }, [P.icone("mais_um"), "Adicionar serviço"]);
    function profDe(l) { return l.prof ? l.prof.value : "eu"; }
    // Horário sugerido: com o mesmo barbeiro da linha anterior, logo depois dela; com outro barbeiro, junto com a primeira
    function ajustarHoras() {
      linhas.forEach(function (l, i) {
        if (!i || !l.horaAuto) return;
        var ant = linhas[i - 1];
        l.hora.value = profDe(l) === profDe(ant) ? horaMais(ant.hora.value, ant.dur.value) : linhas[0].hora.value;
      });
    }
    function atualizarLinhas() {
      linhas.forEach(function (l, i) {
        l.titulo.textContent = linhas.length > 1 ? "Serviço " + (i + 1) : "Serviço";
        l.tirar.hidden = linhas.length < 2;
      });
      adicionar.hidden = linhas.length >= MAX_LINHAS;
    }
    function novaLinha(base) {
      var l = { horaAuto: !!base.horaAuto, durMexida: false };
      l.para = h("select", { "aria-label": "Para quem é" }, PARA.map(function (x) { return h("option", { value: x[0], texto: x[1] }); }));
      l.nome = h("input", { maxlength: 60, autocomplete: "off", placeholder: "Ex.: Pedro" });
      l.boxNome = h("label", { class: "campo" }, ["Nome", l.nome]);
      l.boxNome.hidden = true;
      l.servico = h("select", { "aria-label": "Serviço" }, ctx.servicos.map(function (s) { var o = h("option", { value: s.nome, texto: s.nome + (s.preco != null ? " · " + P.brl(s.preco) : "") }); if (s.nome === base.servico) o.selected = true; return o; }));
      l.prof = ctx.dono ? h("select", { "aria-label": "Barbeiro" }, equipe.map(function (e) { var o = h("option", { value: e.id, texto: e.nome }); if (e.id === base.profissionalId) o.selected = true; return o; })) : null;
      l.hora = h("input", { type: "time", step: 300, value: base.horario, "aria-label": "Horário" });
      l.dur = h("select", { "aria-label": "Duração" }, [15, 20, 30, 40, 45, 50, 60, 75, 90, 120].map(function (m) { return h("option", { value: m, texto: P.duracao(m) }); }));
      usarDuracao(l.dur, 30);
      l.titulo = h("b");
      l.tirar = h("button", { type: "button", class: "botao mini perigo" }, [P.icone("lixo"), "Tirar"]);
      l.para.addEventListener("change", function () { l.boxNome.hidden = !l.para.value; if (l.para.value) l.nome.focus(); });
      l.servico.addEventListener("change", function () { l.durMexida = false; tempoDoServico(l); ajustarHoras(); mudouLinha(l); });
      l.dur.addEventListener("change", function () { l.durMexida = true; ajustarHoras(); mudouLinha(l); });
      if (l.prof) l.prof.addEventListener("change", function () { ajustarHoras(); mudouLinha(l); });
      l.hora.addEventListener("input", function () { l.horaAuto = false; ajustarHoras(); desenharLivres(); });
      l.tirar.addEventListener("click", function () {
        var eraPrimeira = l === linhas[0];
        linhas.splice(linhas.indexOf(l), 1);
        l.el.remove();
        if (linhas[0]) linhas[0].horaAuto = false;
        ajustarHoras();
        atualizarLinhas();
        if (eraPrimeira) porLivres();
      });
      l.el = h("fieldset", { class: "enc-linha" }, [
        h("div", { class: "enc-topo" }, [l.titulo, l.tirar]),
        h("div", { class: "grade d2" }, [h("label", { class: "campo" }, ["Para", l.para]), l.boxNome]),
        h("label", { class: "campo" }, ["Serviço", l.servico]),
        h("div", { class: l.prof ? "grade d3" : "grade d2" }, [l.prof ? h("label", { class: "campo" }, ["Barbeiro", l.prof]) : null, h("label", { class: "campo" }, ["Horário", l.hora]), h("label", { class: "campo" }, ["Duração", l.dur])]),
      ]);
      linhas.push(l);
      caixaLinhas.appendChild(l.el);
      tempoDoServico(l);
      if (base.duracao) { usarDuracao(l.dur, base.duracao); l.durMexida = true; }
      atualizarLinhas();
      return l;
    }
    // Serviço que veio junto ("Corte + Barba", da lista de espera): uma linha para cada, um depois do outro
    var partes = String(padrao.servico || "").split(" + ").filter(function (n) { return ctx.servicos.some(function (s) { return s.nome === n; }); });
    // Encaixe começa na hora de agora; agendar começa sem horário (o dono escolhe entre os livres); o que ficou de fora
    // também começa sem horário (o dono põe a hora em que foi feito)
    var agoraHm = String(Math.floor(arred / 60) % 24).padStart(2, "0") + ":" + String(arred % 60).padStart(2, "0");
    novaLinha({ servico: partes[0] || padrao.servico, profissionalId: padrao.profissionalId, horario: padrao.horario || (agendar || fora ? "" : agoraHm), duracao: partes.length > 1 ? null : padrao.duracao });
    partes.slice(1).forEach(function (n) {
      var ult = linhas[linhas.length - 1];
      novaLinha({ servico: n, profissionalId: ult.prof ? ult.prof.value : null, horario: horaMais(ult.hora.value, ult.dur.value), horaAuto: true });
    });
    // Mais um serviço: o mesmo da linha anterior, com o mesmo barbeiro, logo depois (muda o que precisar)
    adicionar.addEventListener("click", function () {
      var ult = linhas[linhas.length - 1];
      var l = novaLinha({ servico: ult.servico.value, profissionalId: ult.prof ? ult.prof.value : null, horario: horaMais(ult.hora.value, ult.dur.value), horaAuto: true });
      if (ult.durMexida) { usarDuracao(l.dur, ult.dur.value); l.durMexida = true; }
      ajustarHoras();
    });
    // Agendar: horários livres do barbeiro da primeira linha, no dia e com o tempo escolhidos (os mesmos que o site
    // mostra). Um toque preenche o horário; dá para escrever outro à mão.
    var livres = agendar && ctx.slug ? h("div", { class: "linha", style: "flex-wrap:wrap" }) : null;
    var livresBox = livres ? h("div", { class: "campo" }, [h("span", { texto: "Horários livres" }), livres]) : null;
    var horasLivres = null, pedidoLivres = 0;
    function desenharLivres() {
      if (!livres || !linhas[0]) return;
      var l = linhas[0];
      if (horasLivres === null) { P.trocar(livres, h("p", { class: "nota p", texto: "Procurando os horários livres…" })); return; }
      if (!horasLivres.length) { P.trocar(livres, h("p", { class: "nota p", texto: "Nenhum horário livre nesse dia com esse tempo. Escolha outro dia ou escreva o horário." })); return; }
      P.trocar(livres, horasLivres.map(function (x) {
        var marcado = x === l.hora.value;
        var b = h("button", { type: "button", class: "botao mini" + (marcado ? " principal" : ""), "aria-pressed": marcado ? "true" : "false", texto: x });
        b.addEventListener("click", function () { l.hora.value = x; l.horaAuto = false; ajustarHoras(); desenharLivres(); });
        return b;
      }));
    }
    function carregarLivres() {
      if (!livres || !linhas[0]) return;
      var l = linhas[0], prof = l.prof ? l.prof.value : ctx.eu && ctx.eu.id, n = ++pedidoLivres;
      if (!prof || !dia.value || dia.value < P.hoje()) { horasLivres = []; desenharLivres(); return; }
      horasLivres = null;
      desenharLivres();
      var q = "?slug=" + encodeURIComponent(ctx.slug) + "&profissional=" + encodeURIComponent(prof) + "&dia=" + dia.value + "&duracao=" + (Number(l.dur.value) || 30);
      fetch("/api/horarios" + q).then(function (r) { return r.json(); })
        .then(function (j) { if (n === pedidoLivres) { horasLivres = j.horarios || []; desenharLivres(); } })
        .catch(function () { if (n === pedidoLivres) { horasLivres = []; desenharLivres(); } });
    }
    function mudouLinha(l) { if (l === linhas[0]) carregarLivres(); }
    // A primeira linha saiu: os horários livres passam para a nova primeira
    function porLivres() { if (livresBox && linhas[0]) { linhas[0].el.appendChild(livresBox); carregarLivres(); } }
    if (livres) { dia.addEventListener("change", carregarLivres); porLivres(); }

    temposDosServicos(ctx.slug).then(function (mapa) {
      tempos = mapa;
      linhas.forEach(function (l) { if (!l.durMexida) tempoDoServico(l); });
      ajustarHoras();
      carregarLivres();
    });

    // Repetir (fase 36, só o dono): as mesmas linhas a cada 1, 2, 3 ou 4 semanas, até a data escolhida
    var repetir = ctx.dono && !fora ? h("select", { name: "repetir" }, REPETIR.map(function (x) { return h("option", { value: x[0], texto: x[1] }); })) : null;
    var ate = h("input", { type: "date", name: "ate" });
    var boxAte = h("label", { class: "campo" }, ["Até", ate]);
    var resumoRepetir = h("p", { class: "nota p" });
    function datasDaSerie() {
      var cada = Number(repetir && repetir.value), lista = [];
      if (!cada || !dia.value || !ate.value) return lista;
      for (var d = dia.value; d <= ate.value && lista.length < 60; d = P.somaDias(d, cada)) lista.push(d);
      return lista;
    }
    function atualizarRepetir() {
      var cada = Number(repetir.value);
      boxAte.hidden = !cada;
      resumoRepetir.hidden = !cada;
      if (!cada) return;
      if (!ate.value || ate.value <= dia.value) ate.value = P.somaDias(dia.value || P.hoje(), 90);
      ate.max = P.somaDias(dia.value || P.hoje(), 366);
      var lista = datasDaSerie();
      resumoRepetir.textContent = lista.length < 2 ? "Com essa data, o horário não chega a se repetir."
        : lista.length + " datas: " + lista.slice(0, 3).map(P.diaCurto).join(", ") + (lista.length > 3 ? " … até " + P.diaCurto(lista[lista.length - 1]) : "") + ". Se alguma data cair em folga ou já tiver cliente, ela fica de fora e o painel avisa.";
    }
    if (repetir) {
      [repetir, ate, dia].forEach(function (c) { c.addEventListener("change", atualizarRepetir); });
      atualizarRepetir();
    }
    P.janela({
      titulo: agendar ? "Agendar horário" : fora ? "Atendimento que ficou de fora" : "Encaixe (sem agendamento)",
      conteudo: h("div", { class: "grade" }, [
        h("p", { class: "nota p", texto: agendar ? "Para marcar o cliente num horário (pelo telefone, pelo WhatsApp ou no balcão para outro dia). Entra na agenda já confirmado. Cliente fora da carteira? Escreva só o nome: não precisa cadastrar."
          : fora ? "Para o atendimento que foi feito e não entrou na agenda. Ele entra no caixa de " + P.dataBr(dia.value) + ", na hora em que foi feito (pode ser aproximada). Depois você diz quanto o cliente pagou e como."
          : "Para o cliente que chegou sem horário marcado e vai ser atendido agora." }),
        h("label", { class: "campo" }, ["Cliente", cliente]),
        sugestoes,
        novoBox,
        semBox,
        fora ? null : h("label", { class: "campo" }, ["Dia", dia]),
        caixaLinhas,
        h("div", { class: "linha" }, adicionar),
        repetir ? h("div", { class: "grade d2" }, [h("label", { class: "campo" }, ["Repetir", repetir]), boxAte]) : null,
        repetir ? resumoRepetir : null,
      ]),
      acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: agendar ? "Agendar" : fora ? "Registrar atendimento" : "Registrar encaixe", classe: "principal", valor: "ok" }],
      validar: function () {
        var t = cliente.value.trim(), d = novoTel.value.replace(/\D/g, "");
        if (t.length < 2) return novo ? "Escreva o nome do cliente novo." : "Informe o nome do cliente.";
        if (!escolhido && /^[\d\s().+-]+$/.test(t)) return novo ? "Escreva o nome do cliente novo." : "Escolha o cliente na lista ou escreva o nome.";
        if (novo && d && (d.length < 10 || d.length > 13)) return "Confira o WhatsApp: DDD e número.";
        if (semCadastro() && semTel.value.trim() && (zapSem().length < 10 || zapSem().length > 11)) return "Confira o WhatsApp: DDD e número.";
        if (linhas.some(function (l) { return !l.hora.value; })) return agendar ? "Escolha o horário: toque num horário livre ou escreva a hora." : "Informe o horário de cada serviço.";
        if (agendar && dia.value < P.hoje()) return "Escolha hoje ou um dia à frente.";
        if (agendar && dia.value === P.hoje() && linhas.some(function (l) { return P.min(l.hora.value) < P.agoraMin() - 5; })) return "Esse horário já passou. Para o cliente que já está aqui, use o Encaixe.";
        if (fora && dia.value === P.hoje() && linhas.some(function (l) { return P.min(l.hora.value) > P.agoraMin() + 5; })) return "Esse horário ainda não chegou. Coloque a hora em que o atendimento foi feito.";
        if (repetir && repetir.value) {
          if (datasDaSerie().length < 2) return "Escolha até quando o horário se repete.";
          if (ate.value > P.somaDias(dia.value, 366)) return "Repita por no máximo 1 ano.";
        }
        return "";
      },
    }).then(function (r) {
      if (r.valor !== "ok") return;
      // Só o nome (sem cadastro): o WhatsApp digitado vale só para a confirmação desta vez; sem ele, ninguém é avisado
      var soNome = semCadastro(), zapDele = soNome ? zapSem() : "", semZap = soNome && !zapDele;
      var itens = linhas.map(function (l) {
        var x = { servico: l.servico.value, horario: l.hora.value, duracao: Number(l.dur.value) };
        if (l.prof) x.profissionalId = l.prof.value;
        if (l.para.value) { x.paraQuem = l.para.value; if (l.nome.value.trim()) x.paraNome = l.nome.value.trim(); }
        return x;
      });
      var corpo = { acao: agendar ? "agendar" : "avulso", cliente: cliente.value.trim(), dia: dia.value };
      // Um serviço só: o corpo de sempre; vários: a lista de itens
      if (itens.length === 1) Object.assign(corpo, itens[0]); else corpo.itens = itens;
      if (escolhido) corpo.clienteId = escolhido.id;
      if (repetir && repetir.value) corpo.repetir = { cada: Number(repetir.value), ate: ate.value };
      // Gravou: avisa (e mostra as datas da série que ficaram de fora)
      var feito = function (res) {
        var s = res && res.serie;
        var comoRepete = s ? (REPETIR.filter(function (x) { return x[0] === String(s.cada); })[0] || ["", ""])[1] : "";
        var pronto = agendar ? "Horário agendado." : fora ? "Atendimento registrado." : "Encaixe registrado na agenda.";
        var aviso = s ? (novo ? "Cliente cadastrado. " : "") + s.criados + " horários marcados, " + comoRepete.toLowerCase() + ", até " + P.dataBr(s.ate) + "."
          : res && res.criados > 1 ? (novo ? "Cliente cadastrado. " : "") + res.criados + (fora ? " serviços registrados." : " serviços marcados na agenda.")
          : novo ? "Cliente cadastrado e " + pronto.charAt(0).toLowerCase() + pronto.slice(1) : pronto;
        P.toast(aviso + (semZap ? " Sem WhatsApp, o cliente não recebe aviso." : ""), "ok");
        ctx.recarregar();
        // Quem abriu pela lista de espera tira o cliente da lista; a aba Caixa pergunta como o cliente pagou cada serviço
        if (padrao.aoRegistrar) padrao.aoRegistrar(res, itens);
        var depois = s && s.pulados && s.pulados.length ? avisarPulados(s.pulados) : Promise.resolve();
        // Agendado: oferece mandar a confirmação para o cliente pelo WhatsApp. Sem cadastro e sem número não há para quem
        // mandar (o aviso na tela já disse isso); com número, ele vale só para esta conversa e não é guardado.
        if (agendar && res && res.pedido && !semZap) {
          depois.then(function () {
            var msg = paraMensagem(res.pedido, itens);
            if (zapDele) msg = Object.assign({}, msg, { clientes: { telefone: zapDele } });
            oferecerWhats("confirmado", msg, ctx, "Horário agendado!", s ? { repete: comoRepete + ", até " + P.dataBr(s.ate) + "." } : null);
          });
        }
      };
      // Horário ocupado: o dono pode confirmar e marcar os dois no mesmo horário (fase 34)
      var mandar = function () {
        P.api("/api/pedido", { corpo: corpo }).then(feito)
          .catch(function (e) { P.sobrepor(e, function () { corpo.sobrepor = true; mandar(); }, erro); });
      };
      if (!novo) { mandar(); return; }
      // Cliente novo: primeiro entra na carteira, depois o encaixe vai para a ficha dele
      P.api("/api/equipe?area=clientes", { corpo: { acao: "salvar", nome: corpo.cliente, telefone: novoTel.value.trim() } })
        .then(function (j) { corpo.clienteId = j.cliente.id; mandar(); })
        .catch(function (e) { P.toast(e.message + " Busque pelo final do telefone para escolher quem já está na carteira.", "erro"); });
    });
    // Mensagem da confirmação: com vários serviços, um por linha (com o barbeiro e o horário de cada um)
    function paraMensagem(pedido, itens) {
      if (itens.length < 2) return pedido;
      var nomes = {};
      equipe.forEach(function (e) { nomes[e.id] = e.nome; });
      return Object.assign({}, pedido, {
        profissional: "",
        codigo: "",
        servico: itens.map(function (x) {
          var quem = nomes[x.profissionalId] || pedido.profissional;
          return x.servico + (x.paraNome ? " (" + x.paraNome + ")" : "") + (quem ? " com " + quem : "") + " às " + x.horario;
        }).join("\n"),
      });
    }
  }
  // ---------- trocar o serviço (pedido da Dom Manolo, 02/12) ----------
  // O cliente marcou corte e vai fazer cabelo e botox: um ou mais serviços no lugar do atual, no mesmo horário. O
  // tempo vem do site (dá para mudar) e o valor vira a soma dos preços cadastrados (o servidor confere e calcula).
  // Tempo maior que encosta no próximo cliente: o painel avisa (o dono pode marcar mesmo assim).
  var MAX_SERVICOS = 4;
  // Serviços cadastrados dentro do nome junto ("Botox + Corte + barba" -> ["Botox", "Corte + barba"]). O nome de um
  // serviço também pode ter " + " (combo): em cada ponto vale o maior nome cadastrado que couber.
  function servicosDoNome(nome, servicos) {
    var conhecidos = {}, partes = String(nome || "").split(" + "), achados = [];
    servicos.forEach(function (s) { conhecidos[s.nome] = true; });
    for (var i = 0; i < partes.length;) {
      var j = partes.length;
      while (j > i && !conhecidos[partes.slice(i, j).join(" + ")]) j--;
      if (j > i) { achados.push(partes.slice(i, j).join(" + ")); i = j; } else i++;
    }
    return achados;
  }
  function trocarServico(p, ctx) {
    var precoDe = {};
    ctx.servicos.forEach(function (s) { precoDe[s.nome] = s.preco; });
    var atuais = servicosDoNome(p.servico, ctx.servicos);
    var antes = Number(p.duracao_min) || 30;
    var tempos = {}, durMexida = false, linhas = [];
    var caixa = h("div", { class: "grade" });
    var adicionar = h("button", { type: "button", class: "botao mini" }, [P.icone("mais_um"), "Adicionar serviço"]);
    var dur = h("select", { "aria-label": "Tempo do atendimento" }, [15, 20, 30, 40, 45, 50, 60, 75, 90, 120].map(function (m) { return h("option", { value: m, texto: P.duracao(m) }); }));
    usarDuracao(dur, antes);
    var resumo = h("p", { class: "nota p" });
    function nomes() { return linhas.map(function (l) { return l.sel.value; }); }
    // Tempo do site somado; algum serviço sem tempo no site: fica o tempo de agora (dá para mudar)
    function tempoDoSite() {
      var t = 0;
      for (var i = 0; i < linhas.length; i++) { var m = tempos[chaveServico(linhas[i].sel.value)]; if (!m) return 0; t += m; }
      return Math.min(t, 240);
    }
    function atualizar() {
      if (!durMexida) usarDuracao(dur, tempoDoSite() || antes);
      var soma = 0, algum = false;
      linhas.forEach(function (l) { var v = precoDe[l.sel.value]; if (v != null && l.sel.value) { soma += Number(v); algum = true; } });
      resumo.textContent = "Fica: " + (algum ? P.brl(soma) : "sem preço") + " · " + P.duracao(dur.value) + ". Antes: " + (p.valor != null ? P.brl(p.valor) : "sem preço") + " · " + P.duracao(antes) + ".";
      adicionar.hidden = linhas.length >= MAX_SERVICOS;
      linhas.forEach(function (l) { l.tirar.hidden = linhas.length < 2; });
    }
    function novaLinha(nome) {
      var l = {};
      l.sel = h("select", { "aria-label": "Serviço" }, [h("option", { value: "", texto: "Escolha o serviço" })].concat(ctx.servicos.map(function (s) {
        var o = h("option", { value: s.nome, texto: s.nome + (s.preco != null ? " · " + P.brl(s.preco) : "") });
        if (s.nome === nome) o.selected = true;
        return o;
      })));
      l.tirar = h("button", { type: "button", class: "botao mini perigo", "aria-label": "Tirar este serviço" }, [P.icone("lixo")]);
      l.sel.addEventListener("change", function () { durMexida = false; atualizar(); });
      l.tirar.addEventListener("click", function () { linhas.splice(linhas.indexOf(l), 1); l.el.remove(); durMexida = false; atualizar(); });
      l.el = h("div", { class: "linha", style: "flex-wrap:nowrap" }, [h("label", { class: "campo", style: "flex:1;min-width:0" }, ["Serviço", l.sel]), l.tirar]);
      linhas.push(l);
      caixa.appendChild(l.el);
      return l;
    }
    (atuais.length ? atuais : [""]).forEach(novaLinha);
    adicionar.addEventListener("click", function () { novaLinha(""); atualizar(); });
    dur.addEventListener("change", function () { durMexida = true; atualizar(); });
    atualizar();
    temposDosServicos(ctx.slug).then(function (mapa) { tempos = mapa; atualizar(); });
    var quando = P.diaCurto(p.dia) + " às " + P.hm(p.horario) + (p.profissional ? " com " + p.profissional : "");
    P.janela({
      titulo: "Trocar serviço",
      conteudo: h("div", { class: "grade" }, [
        h("p", { class: "nota p", texto: "Agora: " + p.servico + ". O horário continua o mesmo (" + quando + ")." }),
        caixa,
        h("div", { class: "linha" }, adicionar),
        h("label", { class: "campo" }, ["Tempo do atendimento", dur]),
        resumo,
      ]),
      acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Trocar serviço", classe: "principal", valor: "ok" }],
      validar: function () {
        if (linhas.some(function (l) { return !l.sel.value; })) return "Escolha o serviço de cada linha (ou tire a linha).";
        if (nomes().join(" + ") === p.servico && Number(dur.value) === antes) return "Nada mudou: escolha outro serviço ou outro tempo.";
        return "";
      },
    }).then(function (r) {
      if (r.valor !== "ok") return;
      var corpo = { acao: "servico", id: p.id, servicos: nomes(), duracao: Number(dur.value) };
      // Tempo novo encosta no próximo cliente: o dono pode confirmar e deixar os dois (fase 34)
      var mandar = function () {
        P.api("/api/pedido", { corpo: corpo }).then(function (res) {
          var n = (res && res.pedido) || {};
          P.toast("Serviço trocado: " + (n.servico || corpo.servicos.join(" + ")) + " · " + P.duracao(n.duracao_min || corpo.duracao) + (n.valor != null ? " · " + P.brl(n.valor) : "") + ".", "ok");
          ctx.recarregar();
        }).catch(function (e) { P.sobrepor(e, function () { corpo.sobrepor = true; mandar(); }, erro); });
      };
      mandar();
    });
  }

  // ---------- trocar o barbeiro (pedido da Dom Manolo, 02/12) ----------
  // O cliente foi atendido por outro barbeiro: o dono troca, mesmo depois do horário. O dia, o horário e o serviço
  // continuam; a comissão vai para o barbeiro novo. Só o dono (o painel do barbeiro não mostra o botão).
  // Se o barbeiro novo já tem outro cliente nesse horário, o painel avisa e o dono pode marcar mesmo assim.
  function trocarBarbeiro(p, ctx) {
    var outros = (ctx.equipe || []).filter(function (e) { return e.id !== p.profissional_id; });
    var sel = h("select", { name: "barbeiro", "aria-label": "Barbeiro" }, [h("option", { value: "", texto: "Escolha o barbeiro" })].concat(outros.map(function (e) { return h("option", { value: e.id, texto: e.nome }); })));
    var realizado = p.status === "realizado";
    var passou = p.dia < P.hoje() || (p.dia === P.hoje() && P.min(P.hm(p.horario)) < P.agoraMin());
    P.janela({
      titulo: "Trocar barbeiro",
      conteudo: h("div", { class: "grade" }, [
        h("p", { class: "nota p", texto: "Agora: " + (p.profissional || "sem barbeiro") + " · " + P.diaCurto(p.dia) + " às " + P.hm(p.horario) + " · " + p.servico + ". O dia, o horário e o serviço continuam os mesmos." }),
        h("label", { class: "campo" }, [realizado || passou ? "Quem atendeu" : "Quem vai atender", sel]),
        h("p", { class: "nota p", texto: realizado ? "A comissão deste atendimento passa para o barbeiro novo."
          : passou ? "O horário já passou: use para registrar quem atendeu de verdade. A comissão vai para o barbeiro novo quando você marcar Realizado."
          : "A comissão vai para o barbeiro novo quando o atendimento for realizado. O cliente não precisa aceitar nada: o horário não muda." }),
      ]),
      acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Trocar barbeiro", classe: "principal", valor: "ok" }],
      validar: function () { return sel.value ? "" : "Escolha o barbeiro."; },
    }).then(function (r) {
      if (r.valor !== "ok") return;
      var corpo = { acao: "barbeiro", id: p.id, profissionalId: sel.value };
      // Barbeiro novo já com outro cliente nesse horário: o dono pode confirmar e deixar os dois (fase 34)
      var mandar = function () {
        P.api("/api/pedido", { corpo: corpo }).then(function (res) {
          var n = (res && res.pedido) || {};
          P.toast("Barbeiro trocado: agora é " + (n.profissional || "o barbeiro escolhido") + ".", "ok");
          ctx.recarregar();
        }).catch(function (e) { P.sobrepor(e, function () { corpo.sobrepor = true; mandar(); }, erro); });
      };
      mandar();
    });
  }

  // Datas da série que ficaram de fora (folga, bloqueio ou já com cliente): o dono marca à mão, se quiser
  function avisarPulados(pulados) {
    return P.janela({
      titulo: "Algumas datas ficaram de fora",
      conteudo: h("div", { class: "grade" }, [
        h("p", { class: "nota", texto: "Estas datas não foram marcadas. Se quiser, marque à mão com outro horário ou com \"Marcar mesmo assim\":" }),
        h("ul", null, pulados.map(function (x) {
          var qual = x.servico ? " · " + x.servico + (x.profissional ? " com " + x.profissional : "") : "";
          return h("li", { texto: P.diaCurto(x.dia) + qual + " · " + (x.motivo === "bloqueio" ? "folga ou horário bloqueado" : "já tem cliente" + (x.horario ? " às " + P.hm(x.horario) : "")) });
        })),
      ]),
      acoes: [{ texto: "Entendi", classe: "principal", valor: "ok" }],
    });
  }

  // De sexta a domingo: a segunda-feira que vem (a janela do horário abre nela, em "A semana"). Nos outros dias, null.
  function segundaDaProxima() {
    var dow = P.diaSemana(P.hoje());
    if (dow >= 1 && dow <= 4) return null;
    return P.somaDias(P.hoje(), dow === 0 ? 1 : 8 - dow);
  }

  // ---------- bloqueios pontuais ----------
  // opcoes: { carregar() -> Promise({dias:[{dia, bloqueios:[]}]}), criar(corpo), remover(id) }
  function editorBloqueios(caixa, opcoes) {
    function carregar() {
      return opcoes.carregar().then(function (sem) {
        var itens = [];
        sem.dias.forEach(function (d) { (d.bloqueios || []).forEach(function (b) { itens.push({ dia: d.dia, b: b }); }); });
        var lista = itens.length
          ? h("div", { class: "lista" }, itens.map(function (x) {
              var rem = h("button", { type: "button", class: "botao p perigo" }, "Remover");
              rem.addEventListener("click", function () { P.acao(rem, opcoes.remover(x.b.id)).then(function () { P.toast("Bloqueio removido.", "ok"); carregar(); }).catch(erro); });
              return h("div", { class: "membro" }, [P.icone("trava"), h("div", { class: "cresce" }, [h("div", { class: "nome", texto: P.diaCurto(x.dia) + " · " + x.b.inicio + " às " + x.b.fim }), x.b.motivo ? h("div", { class: "det", texto: x.b.motivo }) : null]), rem]);
            }))
          : h("p", { class: "nota", texto: "Nenhum horário bloqueado nos próximos 14 dias." });
        var dia = h("input", { type: "date", value: opcoes.dia && opcoes.dia >= P.hoje() ? opcoes.dia : P.hoje(), min: P.hoje() });
        var ini = h("input", { type: "time", value: "12:00", step: 900 });
        var fim = h("input", { type: "time", value: "13:00", step: 900 });
        var motivo = h("input", { maxlength: 80, placeholder: "Motivo (opcional)" });
        var add = h("button", { type: "button", class: "botao principal" }, [P.icone("trava"), "Bloquear horário"]);
        add.addEventListener("click", function () {
          P.acao(add, opcoes.criar({ dia: dia.value, inicio: ini.value, fim: fim.value, motivo: motivo.value.trim() }))
            .then(function () { P.toast("Horário bloqueado: some do site.", "ok"); carregar(); })
            .catch(erro);
        });
        P.trocar(caixa, [
          lista,
          h("div", { class: "grade d3" }, [h("label", { class: "campo" }, ["Dia", dia]), h("label", { class: "campo" }, ["Das", ini]), h("label", { class: "campo" }, ["Até", fim])]),
          h("label", { class: "campo" }, ["Motivo", motivo]),
          add,
        ]);
      }).catch(function (e) { P.trocar(caixa, h("p", { class: "aviso-faixa erro", texto: e.message })); });
    }
    carregar();
    return { recarregar: carregar };
  }

  // ---------- janela "Horário de [nome]" (fase 42) ----------
  // O horário da semana e até quando ele vale: sempre, o mês todo, a semana ou só um dia (imprevisto).
  // opcoes: { nome, escopo: "sempre"|"mes"|"semana"|"dia", dia, ctx,
  //   api: { padrao() -> {origem, dias, agendaSempre}, diaDe(dia) -> {agenda, padrao}, aplicar(corpo) -> resultado,
  //          parar(), voltar(dia) },
  //   bloqueios(dia): abre os Bloqueios já naquela data, aoMudar(): a tela de trás recarrega }
  var NOMES_DIA = { 1: "Segunda", 2: "Terça", 3: "Quarta", 4: "Quinta", 5: "Sexta", 6: "Sábado", 0: "Domingo" };
  var NOMES_MES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  var OPCOES_VALE = [
    ["sempre", "Sempre", "A partir de hoje, sem data para acabar. O site fica aberto 30 dias à frente e se renova sozinho."],
    ["mes", "O mês todo", "Vale do dia 1 (ou de hoje) até o último dia do mês que você escolher."],
    ["semana", "A semana", "Vale de segunda a domingo da semana que você escolher."],
    ["dia", "Só um dia", "Muda um dia só, por exemplo por um imprevisto. O horário dos outros dias não muda."],
  ];
  function somaMes(m, n) {
    var a = m.split("-");
    var t = Number(a[0]) * 12 + Number(a[1]) - 1 + n;
    var mm = (t % 12) + 1;
    return Math.floor(t / 12) + "-" + (mm < 10 ? "0" : "") + mm;
  }
  function segundaDe(iso) { return P.somaDias(iso, -((P.diaSemana(iso) + 6) % 7)); }

  // Uma linha de horário: trabalha/folga, início, fim e almoço
  function linhaHorario(titulo, d, rotuloFolga) {
    var ini = h("input", { type: "time", step: 900, "aria-label": "Início" });
    var fim = h("input", { type: "time", step: 900, "aria-label": "Fim" });
    var ai = h("input", { type: "time", step: 900, "aria-label": "Início do almoço" });
    var af = h("input", { type: "time", step: 900, "aria-label": "Fim do almoço" });
    var chave = h("input", { type: "checkbox", "aria-label": "Trabalha neste dia: " + titulo });
    var rotulo = h("span");
    var nome = h("b", { texto: titulo });
    var horas = h("div", { class: "horas" }, [h("label", null, ["Início", ini]), h("label", null, ["Fim", fim]), h("label", null, ["Almoço de", ai]), h("label", null, ["até", af])]);
    var el = h("div", { class: "dia-semana" }, [h("div", { class: "topo-dia" }, [h("div", { class: "quando" }, [nome]), h("label", { class: "chave" }, [chave, rotulo])]), horas]);
    function pintar() {
      el.classList.toggle("folga", !chave.checked);
      horas.hidden = !chave.checked;
      rotulo.textContent = chave.checked ? "Trabalho" : (rotuloFolga || "Folga");
    }
    chave.addEventListener("change", pintar);
    function por(x) {
      chave.checked = !!x.trabalha;
      ini.value = x.inicio || "09:00";
      fim.value = x.fim || "18:00";
      ai.value = x.almocoInicio || "";
      af.value = x.almocoFim || "";
      pintar();
    }
    por(d);
    return {
      el: el,
      por: por,
      titulo: function (t) { nome.textContent = t; },
      ler: function () { return chave.checked ? { trabalha: true, inicio: ini.value, fim: fim.value, almocoInicio: ai.value, almocoFim: af.value } : { trabalha: false }; },
    };
  }

  // Avise estes clientes: quem ficou fora do novo horário (WhatsApp pronto ou remarcar)
  function avisarClientes(lista, ctx) {
    var itens = lista.map(function (p) {
      var zap = h("button", { type: "button", class: "botao p whats" }, "WhatsApp");
      var rem = h("button", { type: "button", class: "botao p" }, "Remarcar");
      zap.addEventListener("click", function () { P.abrirWhats(P.mensagem("imprevisto", p, ctx && ctx.barbearia), telefoneDe(p)); });
      rem.addEventListener("click", function () { remarcar(p, ctx || {}); });
      return h("div", { class: "membro cliente-aviso" }, [
        h("div", { class: "cresce" }, [h("div", { class: "nome", texto: p.cliente }), h("div", { class: "det", texto: P.diaCurto(p.dia) + " às " + P.hm(p.horario) + " · " + p.servico })]),
        h("div", { class: "linha" }, [zap, rem]),
      ]);
    });
    return P.janela({
      titulo: "Avise estes clientes",
      conteudo: h("div", { class: "grade" }, [h("p", { class: "nota", texto: "Estes horários não cabem mais no novo horário. Mande um WhatsApp ou remarque cada um." }), h("div", { class: "lista" }, itens)]),
      acoes: [{ texto: "Fechar", classe: "principal", valor: "ok" }],
    });
  }

  // Confirmação curta antes de publicar. Resolve com { ok, trocar }.
  function confirmarHorario(r) {
    var corpo = [];
    var periodo = P.dataBr(r.de) + (r.ate !== r.de ? " a " + P.dataBr(r.ate) : "");
    if (r.abertos > 0) corpo.push(h("p", { texto: "Abre " + r.abertos + (r.abertos === 1 ? " dia" : " dias") + " no site, de " + P.dataBr(r.de) + " a " + P.dataBr(r.ate) + "." }));
    else corpo.push(h("p", { texto: r.folgas ? "Nenhum dia abre no site (" + periodo + ": folga)." : "Nada muda no site." }));
    if (r.mudam.length) {
      corpo.push(h("p", { class: "nota", texto: "Mudam:" }));
      var mostra = r.mudam.slice(0, 12).map(function (x) { return h("li", { texto: P.dataBr(x.dia) + " " + x.antes + " → " + x.depois }); });
      if (r.mudam.length > 12) mostra.push(h("li", { texto: "e mais " + (r.mudam.length - 12) + " dia(s)" }));
      corpo.push(h("ul", null, mostra));
    }
    var trocar = null;
    if (r.mantidos.length) {
      corpo.push(h("p", { class: "nota", texto: "Estes dias foram ajustados um a um e não mudam: " + r.mantidos.map(function (x) { return P.dataBr(x.dia) + " (" + x.resumo + ")"; }).join(", ") + "." }));
      trocar = h("input", { type: "checkbox" });
      corpo.push(h("label", { class: "check-linha" }, [trocar, "Trocar também esses dias"]));
    }
    if (r.foraDoHorario.length) {
      corpo.push(h("p", { class: "nota", texto: "Ficam fora do novo horário:" }));
      corpo.push(h("ul", null, r.foraDoHorario.map(function (p) { return h("li", { texto: P.diaCurto(p.dia).toLowerCase() + " " + p.horario + " " + P.primeiroNome(p.cliente) + " (" + p.servico + ")" }); })));
      corpo.push(h("p", { class: "nota p", texto: "Depois de publicar, você pode avisar cada um." }));
    }
    return P.janela({
      titulo: "Publicar no site?",
      conteudo: h("div", { class: "grade" }, corpo),
      acoes: [{ texto: "Voltar", valor: "cancelar" }, { texto: "Publicar", classe: "principal", valor: "ok" }],
    }).then(function (x) { return { ok: x.valor === "ok", trocar: !!(trocar && trocar.checked) }; });
  }

  function janelaHorario(opcoes) {
    var hoje = P.hoje();
    var caixa = h("div", { class: "grade horario-janela" });
    var seg0 = P.segundaDaProxima() || segundaDe(hoje);
    var e = { escopo: opcoes.escopo || null, mes: hoje.slice(0, 7), seg: seg0, padrao: null, semana: null, linhaDia: null, dia: opcoes.dia || hoje };
    var api = opcoes.api;
    var botoes = {};
    var secSemana, secDia, nav, rotuloNav, publicar, notaOrigem, notaDia, bVoltar, parar, descricao;

    P.janela({ titulo: "Horário de " + opcoes.nome, conteudo: caixa, acoes: [{ texto: "Fechar", valor: "cancelar" }] }).then(function () { if (opcoes.aoMudar) opcoes.aoMudar(); });

    function carregar() {
      P.trocar(caixa, h("div", { class: "esqueleto" }));
      api.padrao().then(function (p) {
        e.padrao = p;
        if (!e.escopo) e.escopo = p.agendaSempre ? "sempre" : "semana";
        montar();
      }).catch(function (x) { P.trocar(caixa, h("p", { class: "aviso-faixa erro", texto: x.message })); });
    }

    function textoOrigem() {
      var o = e.padrao.origem;
      return o === "padrao" ? "Este é o horário de sempre. Mude o que precisar e escolha até quando vale."
        : o === "ultima" ? "Ainda não há horário salvo. Os horários abaixo vieram da última semana publicada: confira e publique."
        : "Ainda não há horário salvo. Ajuste os horários e publique.";
    }

    function montar() {
      // As 7 linhas da semana
      var linhas = e.padrao.dias.map(function (d) { return { dow: d.dow, l: linhaHorario(NOMES_DIA[d.dow], d) }; });
      e.semana = { ler: function () { return linhas.map(function (x) { return Object.assign({ dow: x.dow }, x.l.ler()); }); } };
      notaOrigem = h("p", { class: "nota p", texto: textoOrigem() });
      secSemana = h("div", { class: "grade" }, [notaOrigem, h("div", { class: "semana" }, linhas.map(function (x) { return x.l.el; }))]);

      // Só um dia: uma linha só, com o que vale naquela data
      var data = h("input", { type: "date", value: e.dia, min: hoje, max: P.somaDias(hoje, 90), "aria-label": "Dia" });
      e.linhaDia = linhaHorario(P.diaCurto(e.dia), { trabalha: true }, "Folga neste dia");
      notaDia = h("p", { class: "nota p" });
      var bBloq = h("button", { type: "button", class: "botao mini" }, [P.icone("trava"), "Bloquear só um intervalo (ex.: médico das 14h às 16h)"]);
      bBloq.addEventListener("click", function () { if (opcoes.bloqueios) opcoes.bloqueios(data.value || e.dia); });
      bVoltar = h("button", { type: "button", class: "botao p" }, "Voltar ao horário de sempre");
      bVoltar.hidden = true;
      bVoltar.addEventListener("click", function () {
        P.acao(bVoltar, api.voltar(data.value).then(function () {
          P.toast("Pronto: " + P.diaCurto(data.value) + " voltou ao horário de sempre.", "ok");
          if (opcoes.aoMudar) opcoes.aoMudar();
          carregarDia();
        })).catch(erro);
      });
      data.addEventListener("change", function () { if (data.value) { e.dia = data.value; carregarDia(); } });
      function carregarDia() {
        e.linhaDia.titulo(P.diaCurto(e.dia));
        api.diaDe(e.dia).then(function (r) {
          var a = r.agenda;
          var pd = r.padrao || {};
          if (a) e.linhaDia.por({ trabalha: !!a.confirmadaEm, inicio: a.inicio, fim: a.fim, almocoInicio: a.almocoInicio, almocoFim: a.almocoFim });
          else e.linhaDia.por({ trabalha: pd.trabalha !== false, inicio: pd.inicio, fim: pd.fim, almocoInicio: pd.almocoInicio, almocoFim: pd.almocoFim });
          notaDia.textContent = !a ? "Este dia ainda não está no site." : a.origem === "dia" ? "Este dia foi mudado só para ele." : a.confirmadaEm ? "Este dia está no site com o horário abaixo." : "Este dia está de folga (fora do site).";
          bVoltar.hidden = !(a && a.origem === "dia" && e.padrao.origem === "padrao");
        }).catch(erro);
      }
      e.carregarDia = carregarDia;
      secDia = h("div", { class: "grade" }, [
        h("label", { class: "campo" }, ["Qual dia", data]),
        notaDia,
        e.linhaDia.el,
        h("div", { class: "linha" }, [bBloq]),
        bVoltar,
      ]);

      // Vale para
      var opcoesVale = OPCOES_VALE.map(function (x) {
        var b = h("button", { type: "button", class: "opcao-vale", "aria-pressed": "false" }, [h("b", { texto: x[1] }), h("small", { texto: x[2] })]);
        b.addEventListener("click", function () { e.escopo = x[0]; atualizar(); });
        botoes[x[0]] = b;
        return b;
      });
      rotuloNav = h("span", { class: "rotulo" });
      nav = h("div", { class: "navdia" }, [
        h("button", { type: "button", class: "icone", "aria-label": "Anterior", onclick: function () { navegar(-1); } }, P.icone("seta_esq")),
        rotuloNav,
        h("button", { type: "button", class: "icone", "aria-label": "Próximo", onclick: function () { navegar(1); } }, P.icone("seta_dir")),
      ]);
      descricao = h("p", { class: "nota p" });
      publicar = h("button", { type: "button", class: "botao principal g cheio" }, [P.icone("check"), "Publicar no site"]);
      publicar.addEventListener("click", aplicar);
      parar = h("button", { type: "button", class: "botao mini" }, "Parar de abrir sozinho");
      parar.addEventListener("click", function () {
        P.confirmar("Parar de abrir sozinho?", "O site deixa de abrir novos dias sozinho. Os dias que já estão abertos continuam.", "Parar").then(function (ok) {
          if (!ok) return;
          P.acao(parar, api.parar().then(function () {
            e.padrao.agendaSempre = false;
            P.toast("Pronto: o site não abre mais dias sozinho. Os dias que já estão abertos continuam.", "ok");
            if (opcoes.aoMudar) opcoes.aoMudar();
            atualizar();
          })).catch(erro);
        });
      });
      P.trocar(caixa, [
        h("div", { class: "grade" }, [secSemana, secDia]),
        h("div", { class: "vale-para" }, [h("b", { texto: "Vale para" }), h("div", { class: "vale-opcoes" }, opcoesVale)]),
        nav,
        descricao,
        publicar,
        h("div", { class: "linha" }, [parar]),
      ]);
      atualizar();
      if (e.escopo === "dia") carregarDia();
    }

    function navegar(n) {
      if (e.escopo === "mes") {
        var novo = somaMes(e.mes, n);
        if (novo < hoje.slice(0, 7) || novo > somaMes(hoje.slice(0, 7), 2)) return;
        e.mes = novo;
      } else if (e.escopo === "semana") {
        var s = P.somaDias(e.seg, 7 * n);
        if (s < segundaDe(hoje) || s > P.somaDias(hoje, 90)) return;
        e.seg = s;
      }
      atualizar();
    }

    function atualizar() {
      var dia = e.escopo === "dia";
      secSemana.hidden = dia;
      secDia.hidden = !dia;
      Object.keys(botoes).forEach(function (k) {
        botoes[k].setAttribute("aria-pressed", k === e.escopo ? "true" : "false");
        botoes[k].classList.toggle("ativa", k === e.escopo);
      });
      nav.hidden = e.escopo !== "mes" && e.escopo !== "semana";
      if (e.escopo === "mes") rotuloNav.textContent = NOMES_MES[Number(e.mes.slice(5)) - 1] + " de " + e.mes.slice(0, 4);
      if (e.escopo === "semana") rotuloNav.textContent = P.dataBr(e.seg) + " a " + P.dataBr(P.somaDias(e.seg, 6));
      descricao.textContent = e.escopo === "sempre" ? "Vale a partir de hoje: o site abre os próximos 30 dias e renova todo dia. Dias mudados um a um não são trocados."
        : e.escopo === "mes" ? "Vale só para o mês escolhido (dias que já passaram ficam de fora)."
        : e.escopo === "semana" ? "Vale só para a semana escolhida (dias que já passaram ficam de fora)."
        : "Vale só para o dia escolhido.";
      parar.hidden = !e.padrao.agendaSempre;
      if (e.escopo === "dia" && e.carregarDia) e.carregarDia();
    }

    function corpo(simular, trocar) {
      var c = { escopo: e.escopo, simular: simular, trocarAjustes: !!trocar };
      if (e.escopo === "dia") {
        var l = e.linhaDia.ler();
        c.dia = l.trabalha ? { dia: e.dia, inicio: l.inicio, fim: l.fim, almocoInicio: l.almocoInicio, almocoFim: l.almocoFim } : { dia: e.dia, folga: true };
      } else {
        c.dias = e.semana.ler();
        c.de = e.escopo === "mes" ? e.mes + "-01" : e.seg;
      }
      return c;
    }

    function aplicar() {
      P.acao(publicar, api.aplicar(corpo(true, false)).then(function (previa) {
        return confirmarHorario(previa).then(function (c) {
          if (!c.ok) return null;
          return api.aplicar(corpo(false, c.trocar)).then(function (r) {
            P.toast(r.abertos ? "Publicado: " + r.abertos + (r.abertos === 1 ? " dia" : " dias") + " no site." : "Pronto. O site foi atualizado.", "ok");
            if (e.escopo === "sempre") e.padrao.agendaSempre = true;
            if (opcoes.aoMudar) opcoes.aoMudar();
            return api.padrao().then(function (p) {
              e.padrao.origem = p.origem;
              e.padrao.agendaSempre = p.agendaSempre;
              notaOrigem.textContent = textoOrigem();
              atualizar();
              if (r.foraDoHorario && r.foraDoHorario.length) return avisarClientes(r.foraDoHorario, typeof opcoes.ctx === "function" ? opcoes.ctx() : opcoes.ctx);
            });
          });
        });
      })).catch(erro);
    }

    carregar();
    return { recarregar: carregar };
  }

  // Aviso da tela Hoje (dono e barbeiro): quem não abre sozinho e está com a agenda do site acabando ou vazia.
  // equipe: [{ id, nome, cobertura: { agendaSempre, publicadoAte, temPadrao } }]; abrir(e) abre a janela do horário.
  // voce: true no painel do barbeiro (fala "você" em vez do nome).
  P.avisosDeCobertura = function (equipe, abrir, voce) {
    var limite = P.somaDias(P.hoje(), 2);
    var avisos = [];
    (equipe || []).forEach(function (e) {
      var c = e.cobertura;
      if (!c) return;
      var nome = voce ? "Você" : P.primeiroNome(e.nome);
      var texto = null;
      if (c.agendaSempre) {
        if (!c.temPadrao) texto = (voce ? "Sua agenda está sempre aberta, mas você ainda não tem horário salvo" : nome + " está com a agenda sempre aberta, mas ainda não tem horário salvo");
      } else if (!c.publicadoAte) {
        texto = nome + " não tem nenhum dia aberto no site";
      } else if (c.publicadoAte <= limite) {
        texto = (voce ? "Sua agenda" : "A agenda de " + nome) + " no site vai só até " + P.diaCurto(c.publicadoAte).toLowerCase();
      }
      if (!texto) return;
      avisos.push(h("div", { class: "aviso-faixa alerta aviso-cobertura" }, [h("span", { texto: texto + "." }), h("button", { type: "button", class: "botao p principal", texto: "Abrir mais dias", onclick: function () { abrir(e); } })]));
    });
    return avisos;
  };

  P.cartaoPedido = cartaoPedido;
  P.agendar = function (ctx, padrao) { return marcar(ctx, padrao, "agendar"); };
  P.encaixe = function (ctx, padrao) { return marcar(ctx, padrao, "encaixe"); };
  // Atendimento que ficou de fora da agenda (aba Caixa): padrao.dia = o dia do caixa
  P.atendimentoDeFora = function (ctx, padrao) { return marcar(ctx, padrao, "fora"); };
  P.trocarServico = trocarServico;
  // A aba Caixa resolve os atendimentos sem Realizado com as mesmas janelas da agenda
  P.realizado = realizado;
  P.naoRealizado = naoRealizado;
  P.voltarParaRealizado = voltarParaRealizado;
  P.temposDosServicos = temposDosServicos; // a aba Espera usa para saber o tempo do serviço
  P.oferecerHorarios = oferecerHorarios;
  P.venderProduto = venderProduto;
  P.remarcar = remarcar;
  P.oferecerWhats = oferecerWhats;
  P.telefoneDe = telefoneDe;
  P.editorBloqueios = editorBloqueios;
  P.janelaHorario = janelaHorario;
  P.segundaDaProxima = segundaDaProxima;
  P.vazio = function (emoji, texto) { return h("div", { class: "vazio" }, [h("span", { class: "emoji", "aria-hidden": "true", texto: emoji }), h("p", { texto: texto })]); };
})();
