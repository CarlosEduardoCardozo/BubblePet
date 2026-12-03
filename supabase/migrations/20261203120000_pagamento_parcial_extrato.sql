-- Extrato pago com valor diferente do total.
-- valor_pago_centavos: quanto o cliente pagou de fato (null = pagou o total).
--   Pagou a menos: a diferença vira "saldo anterior" no próximo extrato do
--   cliente, e assim por diante até quitar.
--   Pagou a mais: entrou coisa extra; o caixa registra o valor pago.
-- saldo_levado_para: o extrato que recebeu esse saldo (enquanto null, o saldo
--   ainda está pendente e entra no próximo fechamento).
alter table public.fechamentos
  add column if not exists valor_pago_centavos integer
    check (valor_pago_centavos is null or valor_pago_centavos >= 0),
  add column if not exists saldo_levado_para uuid
    references public.fechamentos(id) on delete set null;

create index if not exists fechamentos_saldo_levado_para_idx
  on public.fechamentos(saldo_levado_para);
