-- Integração Asaas: o petshop conecta a própria conta (chave de API) e cobra
-- extrato, mensalidade recorrente, avulso do agendamento e link de pagamento.
-- O webhook do Asaas avisa quando pagou e o valor entra no Caixa sozinho.

-- Conexão: a chave fica cifrada e só o servidor (service role) lê.
create table public.petshop_asaas (
  petshop_id uuid primary key references public.petshops(id) on delete cascade,
  ambiente text not null check (ambiente in ('producao', 'sandbox')),
  api_key_cifrada text not null,
  conta_nome text,
  conta_email text,
  webhook_id text,
  webhook_token text not null,
  dias_vencimento integer not null default 3 check (dias_vencimento between 0 and 30),
  conectado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table public.petshop_asaas enable row level security;
-- Sem policies: só o service role lê/grava (chave e token nunca vão pro navegador).

-- Cliente do Asaas de cada tutor (o Asaas permite duplicados; guardamos o nosso).
create table public.asaas_clientes (
  petshop_id uuid not null references public.petshops(id) on delete cascade,
  tutor_id uuid not null references public.tutores(id) on delete cascade,
  asaas_customer_id text not null,
  ambiente text not null,
  criado_em timestamptz not null default now(),
  primary key (petshop_id, tutor_id, ambiente)
);
alter table public.asaas_clientes enable row level security;
create policy asaas_clientes_leitura on public.asaas_clientes
  for select using (petshop_id = current_petshop_id());

-- Links de pagamento soltos.
create table public.asaas_links (
  id uuid primary key default gen_random_uuid(),
  petshop_id uuid not null references public.petshops(id) on delete cascade,
  asaas_link_id text not null unique,
  nome text not null,
  valor_centavos integer check (valor_centavos is null or valor_centavos > 0),
  recorrente boolean not null default false,
  url text not null,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
alter table public.asaas_links enable row level security;
create policy asaas_links_leitura on public.asaas_links
  for select using (petshop_id = current_petshop_id());

-- Mensalidade do plano cobrada pelo Asaas (assinatura recorrente).
alter table public.assinaturas
  add column asaas_subscription_id text unique,
  add column asaas_ambiente text;

-- Cada cobrança do Asaas que o BubblePet conhece.
create table public.cobrancas (
  id uuid primary key default gen_random_uuid(),
  petshop_id uuid not null references public.petshops(id) on delete cascade,
  origem text not null check (origem in ('extrato', 'agendamento', 'assinatura', 'link')),
  ambiente text not null,
  tutor_id uuid references public.tutores(id) on delete set null,
  fechamento_id uuid references public.fechamentos(id) on delete set null,
  agendamento_id uuid references public.agendamentos(id) on delete set null,
  assinatura_id uuid references public.assinaturas(id) on delete set null,
  link_id uuid references public.asaas_links(id) on delete set null,
  asaas_payment_id text not null unique,
  asaas_subscription_id text,
  descricao text,
  valor_centavos integer not null,
  valor_liquido_centavos integer,
  forma text,
  status text not null default 'pendente'
    check (status in ('pendente', 'pago', 'vencido', 'cancelado', 'estornado')),
  vencimento date,
  invoice_url text,
  boleto_url text,
  pix_copia_cola text,
  pago_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index cobrancas_fechamento_idx on public.cobrancas (fechamento_id) where fechamento_id is not null;
create index cobrancas_agendamento_idx on public.cobrancas (agendamento_id) where agendamento_id is not null;
create index cobrancas_petshop_idx on public.cobrancas (petshop_id, criado_em desc);
alter table public.cobrancas enable row level security;
create policy cobrancas_leitura on public.cobrancas
  for select using (petshop_id = current_petshop_id());

-- Eventos recebidos do webhook (o Asaas entrega pelo menos uma vez: o id
-- do evento evita processar duas vezes).
create table public.asaas_eventos (
  id text primary key,
  petshop_id uuid not null references public.petshops(id) on delete cascade,
  evento text not null,
  payload jsonb not null,
  recebido_em timestamptz not null default now(),
  processado_em timestamptz,
  erro text
);
alter table public.asaas_eventos enable row level security;

-- Entrada do caixa que veio de uma cobrança do Asaas.
alter table public.lancamentos
  add column cobranca_id uuid references public.cobrancas(id) on delete set null;
create index lancamentos_cobranca_idx on public.lancamentos (cobranca_id) where cobranca_id is not null;

alter table public.lancamentos drop constraint lancamentos_origem_check;
alter table public.lancamentos add constraint lancamentos_origem_check
  check (origem = any (array['manual', 'extrato', 'recorrencia', 'pdv', 'agendamento', 'asaas']));
