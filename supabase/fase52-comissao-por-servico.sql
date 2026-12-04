-- Fase 52: comissão por serviço (pedido da Dom Manolo, decisões do Tiago em 04/12).
-- Serviços que custam mais para a barbearia (luzes, platinagem, botox, limpeza de pele...) pagam uma % própria ao barbeiro.
-- O dono preenche "Comissão (%)" na lista de preços do Financeiro; vazio (null) = vale a % de cada barbeiro, como antes.
-- Ao marcar Realizado (e ao trocar o barbeiro de um realizado), o atendimento grava a % do serviço, quando houver; senão, a do
-- barbeiro (lib/comissao.js, pctDaComissao). O atendimento de assinante do clube continua com a comissão fixa do plano.
-- Aditivo: coluna nova que pode ficar vazia; nada que já existe muda.

alter table public.servicos_precos add column if not exists comissao_pct numeric(5,2)
  check (comissao_pct is null or (comissao_pct >= 0 and comissao_pct <= 100));
