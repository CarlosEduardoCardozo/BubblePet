-- A rota passa a ficar no agendamento: o petshop monta a saída do dia
-- ("Rota terça de 8h") escolhendo a rota de cada atendimento. Sem rota no
-- agendamento, vale a do cliente (cadastro ou bairro).
alter table agendamentos add column rota_id uuid references rotas (id) on delete set null;

-- Dias da semana em que a rota roda (1 = segunda ... 7 = domingo). Vazio = todos.
alter table rotas add column dias_semana smallint[] not null default '{}'
  check (dias_semana <@ '{1,2,3,4,5,6,7}'::smallint[]);
