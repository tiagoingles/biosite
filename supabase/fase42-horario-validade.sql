-- Fase 42: a validade do horário é escolhida ao configurar cada barbeiro (sempre, o mês, a semana ou só um dia).
--   agenda_dia.origem  = de onde veio o dia: 'sempre', 'mes', 'semana' ou 'dia' (mudado um a um, nunca é
--                        sobrescrito por publicar sempre/mês/semana). Nulo = dado antigo, vale como 'semana'.
--   profissionais.agenda_sempre = o site abre 30 dias à frente sozinho e renova todo dia.
-- Só acrescenta. A coluna barbearias.agenda_publicacao (fase 41) continua no banco, mas a tela não usa mais.
alter table agenda_dia add column if not exists origem text;
alter table agenda_dia drop constraint if exists agenda_dia_origem_check;
alter table agenda_dia add constraint agenda_dia_origem_check check (origem is null or origem in ('sempre','mes','semana','dia'));

alter table profissionais add column if not exists agenda_sempre boolean not null default false;

-- Compatibilidade: barbearias que já estavam em "Sempre aberta" (fase 41) e têm horário padrão
update profissionais set agenda_sempre = true
 where agenda_sempre = false
   and barbearia_id in (select id from barbearias where agenda_publicacao = 'sempre')
   and id in (select profissional_id from disponibilidade);
