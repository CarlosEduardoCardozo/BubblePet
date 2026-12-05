-- Desempenho das regras de acesso (RLS) e índice de agendamentos por pet.
--
-- As policies comparavam `petshop_id = current_petshop_id()` direto. Como a
-- função é security definer, o Postgres não a "abre" dentro da consulta e pode
-- chamá-la uma vez por linha lida — e cada chamada é uma ida à tabela perfis.
-- Com `(select current_petshop_id())` ele calcula uma vez por consulta e
-- reaproveita o valor. O mesmo vale para tem_permissao('...') e auth.uid().
-- Nada muda no que cada usuário pode ver ou alterar: só a forma de calcular.
--
-- Em vez de recriar policy por policy (são dezenas, espalhadas por várias
-- migrações), reescreve a expressão de cada uma do schema public. As do
-- storage ficam como estão (o dono daquela tabela é outro usuário).

do $$
declare
  p record;
  novo_using text;
  novo_check text;
  comando text;
begin
  for p in
    select schemaname, tablename, policyname, cmd as tipo, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (
        coalesce(qual, '') ~ '(current_petshop_id|tem_permissao)\(|auth\.uid\(\)'
        or coalesce(with_check, '') ~ '(current_petshop_id|tem_permissao)\(|auth\.uid\(\)'
      )
  loop
    -- Já embrulhada (migração rodada de novo): pula.
    if coalesce(p.qual, '') || coalesce(p.with_check, '') ~* 'select\s+(public\.)?(current_petshop_id|tem_permissao)\(|select\s+auth\.uid\(\)' then
      continue;
    end if;

    novo_using := p.qual;
    novo_check := p.with_check;

    if novo_using is not null then
      novo_using := regexp_replace(novo_using, '(public\.)?current_petshop_id\(\)', '(select public.current_petshop_id())', 'g');
      novo_using := regexp_replace(novo_using, '(public\.)?tem_permissao\(([^()]*)\)', '(select public.tem_permissao(\2))', 'g');
      novo_using := regexp_replace(novo_using, 'auth\.uid\(\)', '(select auth.uid())', 'g');
    end if;
    if novo_check is not null then
      novo_check := regexp_replace(novo_check, '(public\.)?current_petshop_id\(\)', '(select public.current_petshop_id())', 'g');
      novo_check := regexp_replace(novo_check, '(public\.)?tem_permissao\(([^()]*)\)', '(select public.tem_permissao(\2))', 'g');
      novo_check := regexp_replace(novo_check, 'auth\.uid\(\)', '(select auth.uid())', 'g');
    end if;

    comando := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    -- INSERT só aceita WITH CHECK; os outros tipos aceitam os dois.
    if novo_using is not null and p.tipo <> 'INSERT' then
      comando := comando || format(' using (%s)', novo_using);
    end if;
    if novo_check is not null then
      comando := comando || format(' with check (%s)', novo_check);
    end if;

    execute comando;
  end loop;
end
$$;

-- Histórico e próximos horários de um pet (ficha do cliente, oportunidades,
-- fidelidade, assistente): antes não havia índice por pet em agendamentos.
create index if not exists agendamentos_pet_inicio_idx on public.agendamentos (pet_id, inicio);
