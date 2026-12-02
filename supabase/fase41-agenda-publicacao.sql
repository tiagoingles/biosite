-- Fase 41: como a agenda aparece no site (a barbearia escolhe).
--   'sempre'  = o site fica sempre aberto: os próximos 30 dias se abrem sozinhos com o horário padrão de cada barbeiro;
--   'semana'  = o barbeiro (ou o dono) publica a semana (como era até aqui);
--   'dia'     = publica dia a dia.
-- Só acrescenta: quem já usa fica em 'semana'.
alter table barbearias add column if not exists agenda_publicacao text not null default 'semana';
alter table barbearias drop constraint if exists barbearias_agenda_publicacao_check;
alter table barbearias add constraint barbearias_agenda_publicacao_check check (agenda_publicacao in ('sempre','semana','dia'));
