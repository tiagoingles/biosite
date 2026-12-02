-- Fase 40: modelo de prótese escolhido no simulador da câmera (filtro no site da barbearia).
-- O cliente experimenta os modelos na câmera e o escolhido vai junto com o pedido; o barbeiro vê no painel.
-- Guarda só o código do modelo (ex.: natural, volume, entradas, topo). Nenhuma foto nem vídeo vai para o banco.
-- Aditivo: uma coluna nova, opcional. Pedidos antigos ficam com ela vazia.
alter table public.pedidos add column if not exists protese_modelo text check (protese_modelo is null or char_length(protese_modelo) <= 20);
