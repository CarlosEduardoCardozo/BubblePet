-- Leva e traz (beta): o motorista vê os pets do dia que precisa buscar e
-- entregar, com endereço, checklist, observação, fotos e avisos ao tutor.

-- Endereço do tutor, para buscar e entregar o pet.
alter table tutores
  add column endereco text check (endereco is null or char_length(endereco) <= 200),
  add column bairro text check (bairro is null or char_length(bairro) <= 80),
  add column cidade text check (cidade is null or char_length(cidade) <= 80),
  add column complemento text check (complemento is null or char_length(complemento) <= 80),
  add column referencia text check (referencia is null or char_length(referencia) <= 200),
  -- Já vem marcado nos agendamentos novos deste tutor.
  add column leva_traz_padrao text check (leva_traz_padrao in ('busca', 'entrega', 'busca_entrega'));

-- Quais avisos de leva e traz o tutor deste pet recebe pelo WhatsApp.
alter table pets
  add column avisos_leva_traz text[] not null
    default '{a_caminho,buscado,saiu_entrega,entregue}'
    check (avisos_leva_traz <@ '{a_caminho,buscado,saiu_entrega,entregue}'::text[]);

-- O que o motorista faz neste atendimento (null = o tutor traz e busca).
alter table agendamentos
  add column leva_traz text check (leva_traz in ('busca', 'entrega', 'busca_entrega'));
create index agendamentos_leva_traz_idx on agendamentos (petshop_id, inicio) where leva_traz is not null;

-- O caminho do pet: cada passo guarda quando aconteceu e quem fez.
create table agendamento_transporte (
  agendamento_id uuid primary key references agendamentos (id) on delete cascade,
  petshop_id uuid not null references petshops (id) on delete cascade,
  -- Endereço só deste atendimento (null = o do cadastro do tutor).
  endereco_outro text check (endereco_outro is null or char_length(endereco_outro) <= 300),

  busca_saiu_em timestamptz,
  buscado_em timestamptz,
  no_petshop_em timestamptz,
  busca_falhou_em timestamptz,
  busca_motorista_id uuid references perfis (id) on delete set null,
  -- O que veio com o pet: coleira, guia, caixa, roupa, brinquedo, remédio.
  busca_checklist text[] not null default '{}',
  busca_observacao text check (busca_observacao is null or char_length(busca_observacao) <= 500),

  entrega_saiu_em timestamptz,
  entregue_em timestamptz,
  entrega_falhou_em timestamptz,
  entrega_motorista_id uuid references perfis (id) on delete set null,
  recebido_por text check (recebido_por is null or char_length(recebido_por) <= 80),
  entrega_observacao text check (entrega_observacao is null or char_length(entrega_observacao) <= 500),

  -- Aviso → quando saiu, pra não mandar duas vezes.
  avisos_enviados jsonb not null default '{}',
  atualizado_em timestamptz not null default now()
);
create index agendamento_transporte_petshop_idx on agendamento_transporte (petshop_id);

alter table agendamento_transporte enable row level security;
create policy agendamento_transporte_tenant_isolation on agendamento_transporte
  for all using (petshop_id = public.current_petshop_id())
  with check (petshop_id = public.current_petshop_id());

-- Fotos da busca e da entrega ficam junto das da chegada, separadas pelo momento.
alter table agendamento_midias
  add column momento text not null default 'chegada' check (momento in ('chegada', 'busca', 'entrega'));

alter table mensagens_whatsapp drop constraint if exists mensagens_whatsapp_tipo_check;
alter table mensagens_whatsapp add constraint mensagens_whatsapp_tipo_check
  check (tipo in (
    'teste', 'lembrete', 'confirmacao', 'otp', 'fechamento', 'relatorio', 'retorno',
    'plano_sobrando', 'pet_pronto', 'fidelidade', 'dia_cancelado', 'leva_traz'
  ));

-- A equipe pode ganhar a área "motorista" (tela do leva e traz).
alter table public.perfis drop constraint if exists perfis_permissoes_check;
alter table public.perfis add constraint perfis_permissoes_check
  check (permissoes <@ array['agenda', 'motorista', 'clientes', 'planos', 'servicos', 'estoque', 'financeiro', 'configuracoes']::text[]);
