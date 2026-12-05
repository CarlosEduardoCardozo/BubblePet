-- Módulo fiscal (Focus NFe): nota de serviço (NFS-e), NF-e e cupom fiscal
-- (NFC-e). O admin da plataforma libera o módulo por petshop; o petshop
-- preenche os dados fiscais e o certificado, e o sistema cadastra a empresa
-- na conta Focus da plataforma.

-- Configuração fiscal do petshop. Só o servidor grava (cliente só lê).
create table petshop_fiscal (
  petshop_id uuid primary key references petshops (id) on delete cascade,
  -- Liberado pelo admin da plataforma. Sem isso o módulo não aparece.
  liberado boolean not null default false,
  liberado_em timestamptz,
  ambiente text not null default 'homologacao' check (ambiente in ('homologacao', 'producao')),

  cnpj text check (cnpj is null or cnpj ~ '^\d{14}$'),
  razao_social text check (razao_social is null or char_length(razao_social) <= 120),
  nome_fantasia text check (nome_fantasia is null or char_length(nome_fantasia) <= 120),
  inscricao_estadual text check (inscricao_estadual is null or char_length(inscricao_estadual) <= 20),
  inscricao_municipal text check (inscricao_municipal is null or char_length(inscricao_municipal) <= 20),
  -- 1 Simples, 2 Simples excesso de sublimite, 3 Regime normal, 4 MEI.
  regime_tributario smallint check (regime_tributario between 1 and 4),
  logradouro text check (logradouro is null or char_length(logradouro) <= 120),
  numero text check (numero is null or char_length(numero) <= 20),
  complemento text check (complemento is null or char_length(complemento) <= 60),
  bairro text check (bairro is null or char_length(bairro) <= 60),
  municipio text check (municipio is null or char_length(municipio) <= 60),
  -- Código IBGE de 7 dígitos (vai na NFS-e).
  codigo_municipio text check (codigo_municipio is null or codigo_municipio ~ '^\d{7}$'),
  uf text check (uf is null or uf ~ '^[A-Z]{2}$'),
  cep text check (cep is null or cep ~ '^\d{8}$'),
  email text check (email is null or char_length(email) <= 120),
  telefone text check (telefone is null or char_length(telefone) <= 20),

  habilita_nfse boolean not null default false,
  -- NFS-e no padrão nacional (DPS) em vez do webservice da prefeitura.
  nfse_nacional boolean not null default false,
  habilita_nfce boolean not null default false,
  habilita_nfe boolean not null default false,

  -- Padrões da nota de serviço.
  item_lista_servico text check (item_lista_servico is null or char_length(item_lista_servico) <= 10),
  codigo_tributario_municipio text check (codigo_tributario_municipio is null or char_length(codigo_tributario_municipio) <= 30),
  codigo_tributacao_nacional_iss text check (codigo_tributacao_nacional_iss is null or char_length(codigo_tributacao_nacional_iss) <= 10),
  codigo_cnae text check (codigo_cnae is null or codigo_cnae ~ '^\d{7}$'),
  aliquota_iss numeric(5, 2) check (aliquota_iss is null or (aliquota_iss >= 0 and aliquota_iss <= 10)),
  iss_retido boolean not null default false,
  natureza_operacao_nfse text not null default '1' check (natureza_operacao_nfse in ('1', '2', '3', '4', '5', '6')),
  discriminacao_padrao text check (discriminacao_padrao is null or char_length(discriminacao_padrao) <= 500),

  -- Padrões dos produtos (cada produto pode ter os seus).
  cfop_padrao text not null default '5102' check (cfop_padrao ~ '^\d{4}$'),
  icms_situacao_padrao text not null default '102' check (char_length(icms_situacao_padrao) between 2 and 3),
  icms_origem_padrao smallint not null default 0 check (icms_origem_padrao between 0 and 8),
  pis_cofins_situacao_padrao text not null default '49' check (char_length(pis_cofins_situacao_padrao) = 2),

  -- Cadastro na Focus.
  focus_empresa_id text,
  certificado_valido_ate timestamptz,
  certificado_cnpj text,
  csc_configurado boolean not null default false,
  sincronizado_em timestamptz,
  erro_sincronizacao text,
  atualizado_em timestamptz not null default now()
);

alter table petshop_fiscal enable row level security;
create policy petshop_fiscal_ler on petshop_fiscal
  for select using (petshop_id = public.current_petshop_id());

-- Segredos da Focus (tokens da empresa e do retorno). Sem policy: só o service role.
create table petshop_fiscal_segredos (
  petshop_id uuid primary key references petshops (id) on delete cascade,
  token_producao text,
  token_homologacao text,
  webhook_segredo text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  hooks jsonb not null default '{}',
  atualizado_em timestamptz not null default now()
);
alter table petshop_fiscal_segredos enable row level security;

-- Campos fiscais do produto (nulos = padrão do petshop).
alter table produtos
  add column ncm text check (ncm is null or ncm ~ '^\d{8}$'),
  add column cfop text check (cfop is null or cfop ~ '^\d{4}$'),
  add column cest text check (cest is null or cest ~ '^\d{7}$'),
  add column gtin text check (gtin is null or gtin ~ '^\d{8,14}$'),
  add column icms_origem smallint check (icms_origem is null or icms_origem between 0 and 8),
  add column icms_situacao text check (icms_situacao is null or char_length(icms_situacao) between 2 and 3);

-- Venda de produtos no balcão.
create table vendas (
  id uuid primary key default gen_random_uuid(),
  petshop_id uuid not null references petshops (id) on delete cascade,
  tutor_id uuid references tutores (id) on delete set null,
  -- Quem vai na nota quando não é um cliente cadastrado (ou outro documento).
  cliente_nome text check (cliente_nome is null or char_length(cliente_nome) <= 120),
  cliente_documento text check (cliente_documento is null or cliente_documento ~ '^(\d{11}|\d{14})$'),
  subtotal_centavos int not null check (subtotal_centavos >= 0),
  desconto_centavos int not null default 0 check (desconto_centavos >= 0),
  total_centavos int not null check (total_centavos >= 0),
  metodo_id uuid references metodos_pagamento (id) on delete set null,
  parcelas smallint not null default 1 check (parcelas between 1 and 12),
  status text not null default 'concluida' check (status in ('concluida', 'cancelada')),
  observacao text check (observacao is null or char_length(observacao) <= 300),
  criado_por uuid references auth.users (id),
  criado_em timestamptz not null default now(),
  cancelada_em timestamptz
);
create index vendas_petshop_idx on vendas (petshop_id, criado_em desc);

create table venda_itens (
  id uuid primary key default gen_random_uuid(),
  petshop_id uuid not null references petshops (id) on delete cascade,
  venda_id uuid not null references vendas (id) on delete cascade,
  produto_id uuid references produtos (id) on delete set null,
  descricao text not null check (char_length(descricao) between 1 and 120),
  quantidade numeric(10, 2) not null check (quantidade > 0),
  preco_unitario_centavos int not null check (preco_unitario_centavos >= 0),
  total_centavos int not null check (total_centavos >= 0)
);
create index venda_itens_venda_idx on venda_itens (venda_id);

alter table vendas enable row level security;
create policy vendas_tenant on vendas
  for all using (petshop_id = public.current_petshop_id() and public.tem_permissao('vendas'))
  with check (petshop_id = public.current_petshop_id() and public.tem_permissao('vendas'));
alter table venda_itens enable row level security;
create policy venda_itens_tenant on venda_itens
  for all using (petshop_id = public.current_petshop_id() and public.tem_permissao('vendas'))
  with check (petshop_id = public.current_petshop_id() and public.tem_permissao('vendas'));

alter table lancamentos add column venda_id uuid references vendas (id) on delete set null;

-- Notas emitidas. Só o servidor grava; quem é do petshop lê.
create table notas_fiscais (
  id uuid primary key default gen_random_uuid(),
  petshop_id uuid not null references petshops (id) on delete cascade,
  tipo text not null check (tipo in ('nfse', 'nfsen', 'nfce', 'nfe')),
  -- Referência única enviada à Focus.
  ref text not null unique,
  ambiente text not null check (ambiente in ('homologacao', 'producao')),
  status text not null default 'enviando' check (status in (
    'enviando', 'processando_autorizacao', 'autorizado', 'erro_autorizacao', 'negado', 'denegado',
    'cancelado', 'erro_cancelamento', 'falha_envio'
  )),
  agendamento_id uuid references agendamentos (id) on delete set null,
  fechamento_id uuid references fechamentos (id) on delete set null,
  venda_id uuid references vendas (id) on delete set null,
  tutor_id uuid references tutores (id) on delete set null,
  tomador_nome text,
  tomador_documento text,
  valor_centavos int not null check (valor_centavos >= 0),
  numero text,
  serie text,
  chave text,
  codigo_verificacao text,
  url_pdf text,
  url_xml text,
  url_consulta text,
  mensagem text,
  payload jsonb,
  resposta jsonb,
  criado_por uuid references auth.users (id),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  cancelada_em timestamptz,
  justificativa_cancelamento text
);
create index notas_fiscais_petshop_idx on notas_fiscais (petshop_id, criado_em desc);
create index notas_fiscais_agendamento_idx on notas_fiscais (agendamento_id) where agendamento_id is not null;
create index notas_fiscais_fechamento_idx on notas_fiscais (fechamento_id) where fechamento_id is not null;
create index notas_fiscais_venda_idx on notas_fiscais (venda_id) where venda_id is not null;

alter table notas_fiscais enable row level security;
create policy notas_fiscais_ler on notas_fiscais
  for select using (petshop_id = public.current_petshop_id());

-- Nova área da equipe: vendas de produtos.
alter table public.perfis drop constraint if exists perfis_permissoes_check;
alter table public.perfis add constraint perfis_permissoes_check
  check (permissoes <@ array['agenda', 'motorista', 'clientes', 'planos', 'servicos', 'estoque', 'vendas', 'financeiro', 'configuracoes']::text[]);

-- Quem vende enxerga os produtos e lança a venda no caixa, mesmo sem as áreas
-- Estoque e Financeiro.
create policy produtos_vendas_leitura on produtos
  for select using (petshop_id = public.current_petshop_id() and public.tem_permissao('vendas'));
create policy lancamentos_pdv on lancamentos
  for insert with check (petshop_id = public.current_petshop_id() and public.tem_permissao('vendas') and origem = 'pdv');

-- Registra a venda numa transação só: confere o estoque de cada item, dá
-- baixa e grava a venda com os itens. O lançamento no caixa vem depois.
-- p_itens: [{"produto_id": uuid, "quantidade": n, "preco_unitario_centavos": n}]
create or replace function public.registrar_venda(
  p_itens jsonb,
  p_tutor_id uuid,
  p_cliente_nome text,
  p_cliente_documento text,
  p_desconto_centavos int,
  p_metodo_id uuid,
  p_parcelas smallint,
  p_observacao text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_petshop uuid := public.current_petshop_id();
  v_venda uuid := gen_random_uuid();
  v_item jsonb;
  v_produto produtos%rowtype;
  v_qtd numeric;
  v_preco int;
  v_subtotal int := 0;
begin
  if v_petshop is null or not public.tem_permissao('vendas') then
    raise exception 'Seu usuário não pode registrar vendas.';
  end if;
  if jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'Adicione pelo menos um produto.';
  end if;
  if p_tutor_id is not null and not exists (select 1 from tutores where id = p_tutor_id and petshop_id = v_petshop) then
    raise exception 'Cliente não encontrado.';
  end if;
  if p_metodo_id is not null and not exists (select 1 from metodos_pagamento where id = p_metodo_id and petshop_id = v_petshop) then
    raise exception 'Forma de pagamento não encontrada.';
  end if;

  insert into vendas (id, petshop_id, tutor_id, cliente_nome, cliente_documento, subtotal_centavos, desconto_centavos,
                      total_centavos, metodo_id, parcelas, observacao, criado_por)
  values (v_venda, v_petshop, p_tutor_id, nullif(trim(p_cliente_nome), ''), nullif(p_cliente_documento, ''), 0,
          greatest(coalesce(p_desconto_centavos, 0), 0), 0, p_metodo_id, coalesce(p_parcelas, 1),
          nullif(trim(p_observacao), ''), auth.uid());

  for v_item in select * from jsonb_array_elements(p_itens) loop
    v_qtd := (v_item ->> 'quantidade')::numeric;
    v_preco := (v_item ->> 'preco_unitario_centavos')::int;
    if v_qtd is null or v_qtd <= 0 then raise exception 'Quantidade inválida.'; end if;
    if v_preco is null or v_preco < 0 then raise exception 'Preço inválido.'; end if;

    select * into v_produto from produtos
    where id = (v_item ->> 'produto_id')::uuid and petshop_id = v_petshop and ativo
    for update;
    if v_produto.id is null then raise exception 'Produto não encontrado.'; end if;
    if v_produto.quantidade < v_qtd then
      raise exception 'Estoque insuficiente de % (tem %).', v_produto.nome, v_produto.quantidade;
    end if;

    update produtos set quantidade = quantidade - v_qtd, atualizado_em = now() where id = v_produto.id;
    insert into estoque_movimentos (petshop_id, produto_id, tipo, quantidade, saldo_depois, motivo, criado_por)
    values (v_petshop, v_produto.id, 'saida', v_qtd, v_produto.quantidade - v_qtd, 'Venda', auth.uid());
    insert into venda_itens (petshop_id, venda_id, produto_id, descricao, quantidade, preco_unitario_centavos, total_centavos)
    values (v_petshop, v_venda, v_produto.id, v_produto.nome, v_qtd, v_preco, round(v_qtd * v_preco)::int);
    v_subtotal := v_subtotal + round(v_qtd * v_preco)::int;
  end loop;

  if coalesce(p_desconto_centavos, 0) > v_subtotal then
    raise exception 'O desconto passa do valor da venda.';
  end if;
  update vendas
  set subtotal_centavos = v_subtotal,
      total_centavos = v_subtotal - greatest(coalesce(p_desconto_centavos, 0), 0)
  where id = v_venda;
  return v_venda;
end;
$$;
revoke execute on function public.registrar_venda(jsonb, uuid, text, text, int, uuid, smallint, text) from public, anon;
grant execute on function public.registrar_venda(jsonb, uuid, text, text, int, uuid, smallint, text) to authenticated;

-- Cancela a venda: devolve os produtos ao estoque e tira a entrada do caixa.
create or replace function public.cancelar_venda(p_venda_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_petshop uuid := public.current_petshop_id();
  v_item record;
begin
  if v_petshop is null or not public.tem_permissao('vendas') then
    raise exception 'Seu usuário não pode cancelar vendas.';
  end if;
  update vendas set status = 'cancelada', cancelada_em = now()
  where id = p_venda_id and petshop_id = v_petshop and status = 'concluida';
  if not found then raise exception 'Venda não encontrada ou já cancelada.'; end if;

  for v_item in select produto_id, quantidade from venda_itens where venda_id = p_venda_id and produto_id is not null loop
    update produtos set quantidade = quantidade + v_item.quantidade, atualizado_em = now()
    where id = v_item.produto_id and petshop_id = v_petshop;
    insert into estoque_movimentos (petshop_id, produto_id, tipo, quantidade, saldo_depois, motivo, criado_por)
    select v_petshop, id, 'entrada', v_item.quantidade, quantidade, 'Venda cancelada', auth.uid()
    from produtos where id = v_item.produto_id;
  end loop;

  update lancamentos set status = 'cancelado', data_recebimento = null
  where venda_id = p_venda_id and petshop_id = v_petshop;
end;
$$;
revoke execute on function public.cancelar_venda(uuid) from public, anon;
grant execute on function public.cancelar_venda(uuid) to authenticated;
