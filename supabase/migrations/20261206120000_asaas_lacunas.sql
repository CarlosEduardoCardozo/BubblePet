-- Lacunas do Asaas:
-- * aviso da mensalidade pelo WhatsApp perto do vencimento (o Asaas cria a
--   cobrança da assinatura 40 dias antes; avisar na criação seria cedo demais);
-- * estorno parcial (quanto já voltou pro tutor);
-- * a partir de qual mês a mensalidade é cobrada pelo Asaas (antes disso
--   continua no extrato).

alter table public.cobrancas
  add column if not exists aviso_enviado_em timestamptz,
  add column if not exists valor_estornado_centavos integer not null default 0
    check (valor_estornado_centavos >= 0);

create index if not exists cobrancas_aviso_pendente_idx
  on public.cobrancas (vencimento)
  where origem = 'assinatura' and status = 'pendente' and aviso_enviado_em is null;

alter table public.assinaturas
  add column if not exists asaas_desde date;
