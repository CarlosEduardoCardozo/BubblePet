-- Rota no mapa: dentro de cada rota do dia (ex.: "Primeira manhã"), o sistema
-- põe as paradas na ordem do menor caminho, com previsão de chegada, e o
-- tutor acompanha o motorista por um link.

create table rota_viagens (
  id uuid primary key default gen_random_uuid(),
  petshop_id uuid not null references petshops (id) on delete cascade,
  dia date not null,
  lado text not null check (lado in ('busca', 'entrega')),
  -- null = atendimentos sem rota (ou petshop que não usa rotas).
  rota_id uuid references rotas (id) on delete cascade,

  partida text not null check (char_length(partida) between 1 and 300),
  partida_lat double precision not null,
  partida_lng double precision not null,
  chegada text not null check (char_length(chegada) between 1 and 300),
  chegada_lat double precision not null,
  chegada_lng double precision not null,

  -- Na ordem: [{chave, agendamento_ids, endereco, lat, lng, aproximado, distancia_m, duracao_s}]
  -- distancia/duracao = trecho que termina nesta parada.
  paradas jsonb not null default '[]' check (jsonb_typeof(paradas) = 'array'),
  volta_distancia_m int not null default 0,
  volta_duracao_s int not null default 0,
  -- Linha do trajeto no mapa (formato codificado do Google), em pedaços.
  trajeto text[] not null default '{}',

  motorista_id uuid references perfis (id) on delete set null,
  calculada_em timestamptz not null default now(),
  iniciada_em timestamptz,
  finalizada_em timestamptz,
  -- Última posição do motorista; apagada ao finalizar.
  posicao_lat double precision check (posicao_lat between -90 and 90),
  posicao_lng double precision check (posicao_lng between -180 and 180),
  posicao_em timestamptz,

  unique nulls not distinct (petshop_id, dia, lado, rota_id)
);

alter table rota_viagens enable row level security;
create policy rota_viagens_tenant_isolation on rota_viagens
  for all using (petshop_id = (select public.current_petshop_id()))
  with check (petshop_id = (select public.current_petshop_id()));

-- Endereço → ponto no mapa. Evita consultar o Google toda vez; os termos dele
-- permitem guardar por até 30 dias (o app refaz e apaga os vencidos).
create table enderecos_mapa (
  petshop_id uuid not null references petshops (id) on delete cascade,
  chave text not null check (char_length(chave) between 1 and 300),
  lat double precision not null,
  lng double precision not null,
  aproximado boolean not null default false,
  criado_em timestamptz not null default now(),
  primary key (petshop_id, chave)
);

alter table enderecos_mapa enable row level security;
create policy enderecos_mapa_tenant_isolation on enderecos_mapa
  for all using (petshop_id = (select public.current_petshop_id()))
  with check (petshop_id = (select public.current_petshop_id()));

-- Link do tutor para acompanhar o motorista (só o servidor lê pelo token).
create table rota_rastreios (
  token uuid primary key default gen_random_uuid(),
  petshop_id uuid not null references petshops (id) on delete cascade,
  viagem_id uuid not null references rota_viagens (id) on delete cascade,
  agendamento_id uuid not null references agendamentos (id) on delete cascade,
  criado_em timestamptz not null default now(),
  unique (viagem_id, agendamento_id)
);
create index rota_rastreios_agendamento_idx on rota_rastreios (agendamento_id);

alter table rota_rastreios enable row level security;
create policy rota_rastreios_tenant_isolation on rota_rastreios
  for all using (petshop_id = (select public.current_petshop_id()))
  with check (petshop_id = (select public.current_petshop_id()));
