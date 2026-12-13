-- Ficha de pré-atendimento: o petshop gera um link (único, com validade) e
-- manda pro cliente pelo WhatsApp. O cliente preenche os dados dele e dos
-- pets; ao enviar, o tutor e os pets são criados (ou completados, se o
-- telefone já tem cadastro) no petshop que gerou o link.
--
-- O painel lê e escreve com a sessão do usuário (RLS abaixo). A página
-- pública /pre-atendimento/<token> usa o service role no servidor, sempre
-- filtrando pela ficha resolvida a partir do token.

create table pre_atendimentos (
  id uuid primary key default gen_random_uuid(),
  petshop_id uuid not null references petshops (id) on delete cascade,
  -- Segredo do link (/pre-atendimento/<token>). Fica salvo para o petshop
  -- poder copiar o link de novo enquanto ele está pendente.
  token text not null unique check (char_length(token) between 20 and 64),
  -- Sugestões preenchidas pelo petshop ao gerar o link (opcionais).
  nome_cliente text check (nome_cliente is null or char_length(nome_cliente) <= 80),
  telefone text, -- E.164
  status text not null default 'pendente' check (status in ('pendente', 'respondido', 'cancelado')),
  expira_em timestamptz not null,
  -- Tudo o que o cliente respondeu, como chegou (para consulta).
  respostas jsonb check (respostas is null or jsonb_typeof(respostas) = 'object'),
  tutor_id uuid references tutores (id) on delete set null,
  tutor_novo boolean,
  criado_por uuid references auth.users (id) on delete set null,
  criado_em timestamptz not null default now(),
  respondido_em timestamptz
);
create index pre_atendimentos_petshop_idx on pre_atendimentos (petshop_id, criado_em desc);
create index pre_atendimentos_tutor_idx on pre_atendimentos (tutor_id) where tutor_id is not null;

alter table pre_atendimentos enable row level security;

create policy pre_atendimentos_leitura on pre_atendimentos for select
  using (petshop_id = (select public.current_petshop_id()) and (select public.tem_permissao('clientes')));

create policy pre_atendimentos_criar on pre_atendimentos for insert
  with check (petshop_id = (select public.current_petshop_id()) and (select public.tem_permissao('clientes')));

create policy pre_atendimentos_alterar on pre_atendimentos for update
  using (petshop_id = (select public.current_petshop_id()) and (select public.tem_permissao('clientes')))
  with check (petshop_id = (select public.current_petshop_id()) and (select public.tem_permissao('clientes')));
