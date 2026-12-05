-- Entrada de notas: NF-e que os fornecedores emitem contra o CNPJ do
-- petshop, recebidas pela manifestação do destinatário (MDe) da Focus NFe.
-- O petshop confere os itens, dá entrada no estoque e lança as contas a pagar.

alter table petshop_fiscal
  -- Receber as NF-e de fornecedores (liga a manifestação na Focus).
  add column recebe_nfe boolean not null default true,
  -- Data a partir da qual a Focus busca as notas. Enviada uma vez só: a Focus
  -- não deixa trocar depois.
  add column nfe_recebimento_desde date,
  -- Última "versao" lida da Focus (a consulta devolve só as mais novas).
  add column nfe_recebidas_versao bigint not null default 0,
  add column nfe_recebidas_sincronizado_em timestamptz;

create table notas_recebidas (
  id uuid primary key default gen_random_uuid(),
  petshop_id uuid not null references petshops (id) on delete cascade,
  chave text not null check (chave ~ '^\d{44}$'),
  numero text,
  serie text,
  emitente_nome text,
  emitente_documento text,
  valor_centavos int not null default 0 check (valor_centavos >= 0),
  data_emissao timestamptz,
  -- autorizada | cancelada | denegada
  situacao text not null default 'autorizada',
  -- nula | ciencia | confirmacao | desconhecimento | nao_realizada
  manifestacao text check (manifestacao is null or manifestacao in ('ciencia', 'confirmacao', 'desconhecimento', 'nao_realizada')),
  manifestado_em timestamptz,
  -- 0 entrada, 1 saída (do ponto de vista de quem emitiu).
  tipo_nfe smallint,
  versao bigint not null default 0,
  -- A Focus já tem o XML completo (só depois da ciência).
  completa boolean not null default false,
  itens jsonb,
  duplicatas jsonb,
  -- O que o petshop fez com a nota.
  status_entrada text not null default 'pendente' check (status_entrada in ('pendente', 'lancada', 'ignorada')),
  entrada_em timestamptz,
  entrada_por uuid references auth.users (id),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (petshop_id, chave)
);
create index notas_recebidas_petshop_idx on notas_recebidas (petshop_id, data_emissao desc);

alter table notas_recebidas enable row level security;
-- Só o servidor grava (com o token da Focus). A equipe com estoque ou
-- financeiro enxerga.
create policy notas_recebidas_ler on notas_recebidas
  for select using (
    petshop_id = public.current_petshop_id()
    and (public.tem_permissao('estoque') or public.tem_permissao('financeiro'))
  );

-- De-para: o código do produto no fornecedor vira um produto do petshop, para
-- a próxima nota do mesmo fornecedor já vir ligada.
create table produto_codigos_fornecedor (
  petshop_id uuid not null references petshops (id) on delete cascade,
  fornecedor_documento text not null,
  codigo text not null,
  produto_id uuid not null references produtos (id) on delete cascade,
  -- Quantas unidades do estoque vêm em 1 unidade da nota (ex.: caixa com 12).
  fator numeric(10, 3) not null default 1 check (fator > 0),
  atualizado_em timestamptz not null default now(),
  primary key (petshop_id, fornecedor_documento, codigo)
);
alter table produto_codigos_fornecedor enable row level security;
create policy produto_codigos_fornecedor_estoque on produto_codigos_fornecedor
  for all using (petshop_id = public.current_petshop_id() and public.tem_permissao('estoque'))
  with check (petshop_id = public.current_petshop_id() and public.tem_permissao('estoque'));

alter table lancamentos add column nota_recebida_id uuid references notas_recebidas (id) on delete set null;
create index lancamentos_nota_recebida_idx on lancamentos (nota_recebida_id) where nota_recebida_id is not null;

-- Dá entrada na nota numa transação só: cria os produtos novos, soma no
-- estoque com o custo da nota, guarda o de-para e (se pedido e permitido)
-- lança as contas a pagar, uma por duplicata.
-- p_itens: [{"numero_item": n, "codigo": text, "descricao": text,
--   "produto_id": uuid | null, "novo": {"nome","categoria","unidade","ncm","gtin"} | null,
--   "quantidade": n (já na unidade do estoque), "fator": n, "total_centavos": n}]
-- Item sem produto_id e sem novo fica fora do estoque.
-- p_parcelas: [{"vencimento": "yyyy-mm-dd", "valor_centavos": n}]
create or replace function public.dar_entrada_nota_recebida(
  p_nota_id uuid,
  p_itens jsonb,
  p_parcelas jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_petshop uuid := public.current_petshop_id();
  v_nota notas_recebidas%rowtype;
  v_item jsonb;
  v_produto uuid;
  v_qtd numeric;
  v_total int;
  v_saldo numeric;
  v_caixa uuid;
  v_categoria uuid;
  v_grupo uuid := gen_random_uuid();
  v_parcela jsonb;
  v_i int := 0;
  v_n int;
  v_desc text;
begin
  if v_petshop is null or not public.tem_permissao('estoque') then
    raise exception 'Seu usuário não pode dar entrada em notas.';
  end if;

  select * into v_nota from notas_recebidas where id = p_nota_id and petshop_id = v_petshop for update;
  if v_nota.id is null then raise exception 'Nota não encontrada.'; end if;
  if v_nota.status_entrada = 'lancada' then raise exception 'Essa nota já teve entrada.'; end if;
  if v_nota.situacao <> 'autorizada' then raise exception 'Essa nota não está autorizada (situação: %).', v_nota.situacao; end if;
  if jsonb_typeof(p_itens) <> 'array' then raise exception 'Itens inválidos.'; end if;

  for v_item in select * from jsonb_array_elements(p_itens) loop
    v_qtd := (v_item ->> 'quantidade')::numeric;
    v_total := coalesce((v_item ->> 'total_centavos')::int, 0);
    v_produto := nullif(v_item ->> 'produto_id', '')::uuid;

    if v_produto is null and jsonb_typeof(v_item -> 'novo') = 'object' then
      insert into produtos (petshop_id, nome, categoria, unidade, quantidade, ncm, gtin)
      values (
        v_petshop,
        left(trim(v_item -> 'novo' ->> 'nome'), 120),
        coalesce(nullif(v_item -> 'novo' ->> 'categoria', ''), 'outro'),
        coalesce(nullif(v_item -> 'novo' ->> 'unidade', ''), 'un'),
        0,
        case when (v_item -> 'novo' ->> 'ncm') ~ '^\d{8}$' then v_item -> 'novo' ->> 'ncm' end,
        case when (v_item -> 'novo' ->> 'gtin') ~ '^\d{8,14}$' then v_item -> 'novo' ->> 'gtin' end
      )
      returning id into v_produto;
    elsif v_produto is not null then
      if not exists (select 1 from produtos where id = v_produto and petshop_id = v_petshop) then
        raise exception 'Produto não encontrado.';
      end if;
    end if;

    continue when v_produto is null;
    if v_qtd is null or v_qtd <= 0 then raise exception 'Quantidade inválida no item %.', v_item ->> 'descricao'; end if;

    update produtos
    set quantidade = quantidade + v_qtd,
        custo_centavos = case when v_total > 0 then round(v_total / v_qtd)::int else custo_centavos end,
        ativo = true,
        atualizado_em = now()
    where id = v_produto
    returning quantidade into v_saldo;

    insert into estoque_movimentos (petshop_id, produto_id, tipo, quantidade, saldo_depois, motivo, criado_por)
    values (v_petshop, v_produto, 'entrada', v_qtd, v_saldo,
            left('NF-e ' || coalesce(v_nota.numero, '') || ' · ' || coalesce(v_nota.emitente_nome, 'fornecedor'), 200),
            auth.uid());

    if v_nota.emitente_documento is not null and coalesce(v_item ->> 'codigo', '') <> '' then
      insert into produto_codigos_fornecedor (petshop_id, fornecedor_documento, codigo, produto_id, fator)
      values (v_petshop, v_nota.emitente_documento, v_item ->> 'codigo', v_produto,
              greatest(coalesce((v_item ->> 'fator')::numeric, 1), 0.001))
      on conflict (petshop_id, fornecedor_documento, codigo)
      do update set produto_id = excluded.produto_id, fator = excluded.fator, atualizado_em = now();
    end if;
  end loop;

  if jsonb_typeof(p_parcelas) = 'array' and jsonb_array_length(p_parcelas) > 0 then
    if not public.tem_permissao('financeiro') then
      raise exception 'Seu usuário não pode lançar contas a pagar (área Financeiro).';
    end if;
    select id into v_caixa from caixas where petshop_id = v_petshop and principal;
    if v_caixa is null then raise exception 'Cadastre o caixa principal no financeiro.'; end if;

    select id into v_categoria from categorias_financeiras
    where petshop_id = v_petshop and tipo = 'saida' and nome = 'Compra de mercadorias';
    if v_categoria is null then
      insert into categorias_financeiras (petshop_id, nome, tipo)
      values (v_petshop, 'Compra de mercadorias', 'saida')
      returning id into v_categoria;
    end if;

    v_n := jsonb_array_length(p_parcelas);
    v_desc := left('NF-e ' || coalesce(v_nota.numero, '') || ' · ' || coalesce(v_nota.emitente_nome, 'fornecedor'), 200);
    for v_parcela in select * from jsonb_array_elements(p_parcelas) loop
      v_i := v_i + 1;
      if coalesce((v_parcela ->> 'valor_centavos')::int, 0) <= 0 then raise exception 'Parcela sem valor.'; end if;
      insert into lancamentos (petshop_id, tipo, descricao, valor_bruto_centavos, caixa_id, categoria_id, grupo_id,
                               parcela_numero, parcelas_total, status, competencia, data_prevista, origem,
                               nota_recebida_id)
      values (v_petshop, 'saida', v_desc, (v_parcela ->> 'valor_centavos')::int, v_caixa, v_categoria, v_grupo,
              v_i, least(v_n, 12), 'previsto', coalesce(v_nota.data_emissao::date, current_date),
              (v_parcela ->> 'vencimento')::date, 'manual', v_nota.id);
    end loop;
  end if;

  update notas_recebidas
  set status_entrada = 'lancada', entrada_em = now(), entrada_por = auth.uid(), atualizado_em = now()
  where id = v_nota.id;
end;
$$;
revoke execute on function public.dar_entrada_nota_recebida(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.dar_entrada_nota_recebida(uuid, jsonb, jsonb) to authenticated;
