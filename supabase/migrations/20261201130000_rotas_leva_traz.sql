-- Rotas do leva e traz: o petshop cria rotas com nome e diz quais bairros
-- entram em cada uma. O cliente cai na rota pelo bairro, ou numa rota
-- escolhida à mão no cadastro dele.

create table rotas (
  id uuid primary key default gen_random_uuid(),
  petshop_id uuid not null references petshops (id) on delete cascade,
  nome text not null check (char_length(trim(nome)) between 1 and 60),
  cor text not null default '#7c3aed' check (cor ~ '^#[0-9a-fA-F]{6}$'),
  ordem int not null default 0,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
create index rotas_petshop_idx on rotas (petshop_id, ordem);

-- Bairro (normalizado: minúsculo, sem acento nem pontuação) → rota.
create table rota_bairros (
  petshop_id uuid not null references petshops (id) on delete cascade,
  bairro_chave text not null check (char_length(bairro_chave) between 1 and 80),
  rota_id uuid not null references rotas (id) on delete cascade,
  primary key (petshop_id, bairro_chave)
);

alter table tutores add column rota_id uuid references rotas (id) on delete set null;

alter table rotas enable row level security;
create policy rotas_leitura on rotas for select using (petshop_id = public.current_petshop_id());
create policy rotas_escrita on rotas for all
  using (petshop_id = public.current_petshop_id() and public.tem_permissao('configuracoes'))
  with check (petshop_id = public.current_petshop_id() and public.tem_permissao('configuracoes'));

alter table rota_bairros enable row level security;
create policy rota_bairros_leitura on rota_bairros for select using (petshop_id = public.current_petshop_id());
create policy rota_bairros_escrita on rota_bairros for all
  using (petshop_id = public.current_petshop_id() and public.tem_permissao('configuracoes'))
  with check (petshop_id = public.current_petshop_id() and public.tem_permissao('configuracoes'));
