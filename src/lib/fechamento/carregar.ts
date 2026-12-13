import "server-only";

import { DateTime } from "luxon";
import type { Adicional } from "@/lib/adicionais";
import { doBanco } from "@/lib/servicos-extras";
import type { SupabaseClient } from "@supabase/supabase-js";
import { todasAsLinhas } from "@/lib/supabase/paginar";
import {
  calcularFechamentos,
  intervaloCompetencia,
  STATUS_REALIZADO,
  ZONE,
  type AgendamentoConcluido,
  type AssinaturaAtiva,
  type FechamentoTutor,
  type ItemFechamento,
} from "./calcular";

type Um<T> = T | T[] | null | undefined;
// Embeds many-to-one voltam como objeto na API real, mas a inferência do
// supabase-js sem tipos gerados não é confiável — normaliza defensivamente.
function um<T>(v: Um<T>): T | undefined {
  return Array.isArray(v) ? v[0] : (v ?? undefined);
}

const SELECT_AGENDAMENTO =
  "id, inicio, valor_centavos, origem_plano, fidelidade_resgate, adicionais, servicos_extras, pago_em, pets(id, nome, tutor_id), servicos(nome, preco_centavos), assinaturas(planos(nome, creditos_mes))";

type LinhaAgendamento = {
  id: string;
  inicio: string;
  valor_centavos: number | null;
  origem_plano: boolean;
  fidelidade_resgate?: boolean | null;
  adicionais: Adicional[] | null;
  servicos_extras?: unknown;
  pago_em?: string | null;
  pets: unknown;
  servicos: unknown;
  assinaturas: unknown;
};

function paraAgendamentos(rows: LinhaAgendamento[] | null, agendado = false): AgendamentoConcluido[] {
  const lista: AgendamentoConcluido[] = [];
  for (const row of rows ?? []) {
    const pet = um(row.pets as Um<{ id: string; nome: string; tutor_id: string }>);
    const servico = um(row.servicos as Um<{ nome: string; preco_centavos: number }>);
    if (!pet || !servico) continue;
    const plano = um(um(row.assinaturas as Um<{ planos: Um<{ nome: string; creditos_mes: number }> }>)?.planos);
    lista.push({
      id: row.id,
      inicio: row.inicio,
      valor_centavos: row.valor_centavos,
      origem_plano: row.origem_plano,
      fidelidade_resgate: row.fidelidade_resgate ?? false,
      adicionais: row.adicionais ?? [],
      servicosExtras: doBanco(row.servicos_extras),
      pagoEm: row.pago_em ?? null,
      agendado,
      pet,
      servico,
      plano: plano ?? null,
    });
  }
  return lista;
}

async function carregarAssinaturasAtivas(
  supabase: SupabaseClient,
  petshopId: string,
  ateData?: string
): Promise<AssinaturaAtiva[]> {
  const { data } = await todasAsLinhas((de, ate) => {
    let query = supabase
      .from("assinaturas")
      .select(
        "id, inicio, preco_centavos, asaas_subscription_id, asaas_desde, pets(id, nome, tutor_id), planos(nome, preco_centavos, creditos_mes, servicos(nome)), assinatura_pets_adicionais(preco_centavos, pets(id, nome))"
      )
      .eq("petshop_id", petshopId)
      .eq("status", "ativa");
    if (ateData) query = query.lte("inicio", ateData);
    return query.order("id").range(de, ate);
  });

  const ativas: AssinaturaAtiva[] = [];
  for (const row of data ?? []) {
    const pet = um(row.pets as Um<{ id: string; nome: string; tutor_id: string }>);
    const plano = um(
      row.planos as Um<{ nome: string; preco_centavos: number; creditos_mes: number; servicos: Um<{ nome: string }> }>
    );
    if (!pet || !plano) continue;
    ativas.push({
      id: row.id,
      cobradaNoAsaas: !!row.asaas_subscription_id,
      asaasDesde: row.asaas_desde ?? null,
      pet,
      plano: {
        nome: plano.nome,
        preco_centavos: plano.preco_centavos,
        creditos_mes: plano.creditos_mes,
        servicoNome: um(plano.servicos)?.nome ?? null,
      },
      preco_centavos: row.preco_centavos,
      adicionais: ((row.assinatura_pets_adicionais as { preco_centavos: number; pets: unknown }[]) ?? []).flatMap(
        (ad) => {
          const p = um(ad.pets as Um<{ id: string; nome: string }>);
          return p ? [{ pet: p, preco_centavos: ad.preco_centavos }] : [];
        }
      ),
    });
  }
  return ativas;
}

export async function carregarTutores(supabase: SupabaseClient, petshopId: string) {
  const { data } = await todasAsLinhas((de, ate) =>
    supabase.from("tutores").select("id, nome, telefone").eq("petshop_id", petshopId).order("id").range(de, ate)
  );
  return new Map((data ?? []).map((t) => [t.id, { nome: t.nome, telefone: t.telefone }]));
}

/**
 * Movimento do mês-calendário (pra números do Dashboard e do relatório):
 * banhos realizados na competência + mensalidades ativas. Não é o que vai
 * ser cobrado — pra isso, ver `carregarPendencias`.
 */
export async function carregarBaseFechamento(
  supabase: SupabaseClient,
  petshopId: string,
  competencia: string,
  // Sem a lista de clientes (nomes e telefones): o Início e o Financeiro só
  // precisam dos totais, e os relatórios de vários meses leem a lista uma vez.
  opts: { comTutores?: boolean } = {}
): Promise<{
  fechamentos: FechamentoTutor[];
  tutores: Map<string, { nome: string; telefone: string }>;
}> {
  const { inicio, fim } = intervaloCompetencia(competencia);
  const agora = new Date().toISOString();
  const limite = fim < agora ? fim : agora;

  const [{ data: ags }, ativas, tutores] = await Promise.all([
    todasAsLinhas((de, ate) =>
      supabase
        .from("agendamentos")
        .select(SELECT_AGENDAMENTO)
        .eq("petshop_id", petshopId)
        .in("status", [...STATUS_REALIZADO])
        .gte("inicio", inicio)
        .lt("inicio", limite)
        .order("inicio")
        .order("id")
        .range(de, ate)
    ),
    // Só os planos que já existiam naquele mês: meses antigos não herdam planos novos.
    carregarAssinaturasAtivas(supabase, petshopId, DateTime.fromISO(competencia, { zone: ZONE }).endOf("month").toISODate()!),
    opts.comTutores === false
      ? Promise.resolve(new Map<string, { nome: string; telefone: string }>())
      : carregarTutores(supabase, petshopId),
  ]);

  return {
    fechamentos: calcularFechamentos({
      agendamentos: paraAgendamentos(ags as LinhaAgendamento[] | null),
      assinaturas: ativas,
      competencia,
    }),
    tutores,
  };
}

export type Pendencia = FechamentoTutor & {
  agendamentoIds: string[];
  /** Extratos pagos a menos cujo saldo entra neste. */
  saldoIds: string[];
};

/** "Saldo do extrato de outubro" (ou "de 05/11 a 20/11" se for do mesmo mês). */
function descricaoSaldo(f: { competencia: string; periodo_inicio: string | null; periodo_fim: string | null }, competenciaAtual: string): string {
  if (f.competencia !== competenciaAtual) {
    return `Saldo do extrato de ${DateTime.fromISO(f.competencia).setLocale("pt-BR").toFormat("LLLL")}`;
  }
  if (f.periodo_inicio && f.periodo_fim) {
    const i = DateTime.fromISO(f.periodo_inicio).toFormat("dd/LL");
    const fim = DateTime.fromISO(f.periodo_fim).toFormat("dd/LL");
    return `Saldo do extrato ${i === fim ? `de ${i}` : `de ${i} a ${fim}`}`;
  }
  return "Saldo do extrato anterior";
}

/**
 * A mensalidade desse mês é cobrada pela assinatura do Asaas? Só a partir do
 * mês do primeiro vencimento lá; os meses antes continuam no extrato. Sem a
 * data (assinaturas antigas), vale pra todos os meses.
 */
function cobradaNoAsaasEm(a: AssinaturaAtiva, competencia: string): boolean {
  if (!a.cobradaNoAsaas) return false;
  if (!a.asaasDesde) return true;
  return competencia.slice(0, 7) >= a.asaasDesde.slice(0, 7);
}

/**
 * O que ainda não foi cobrado até `corte`, por cliente: todo banho realizado
 * que não está em nenhum extrato enviado/pago (os que estão no rascunho do
 * cliente entram de novo, pra recalcular) + a mensalidade da competência dos
 * planos ativos, se ainda não foi cobrada.
 */
export async function carregarPendencias(
  supabase: SupabaseClient,
  petshopId: string,
  opts: { competencia: string; corte: string; rascunhoIds: string[] }
): Promise<{ pendencias: Pendencia[]; tutores: Map<string, { nome: string; telefone: string }> }> {
  const fimCompetencia = DateTime.fromISO(opts.competencia, { zone: ZONE }).endOf("month").toISODate()!;

  const agsQuery = todasAsLinhas((de, ate) => {
    const q = supabase
      .from("agendamentos")
      .select(SELECT_AGENDAMENTO)
      .eq("petshop_id", petshopId)
      .in("status", [...STATUS_REALIZADO])
      .lt("inicio", opts.corte);
    return (
      opts.rascunhoIds.length > 0
        ? q.or(`fechamento_id.is.null,fechamento_id.in.(${opts.rascunhoIds.join(",")})`)
        : q.is("fechamento_id", null)
    )
      .order("inicio")
      .order("id")
      .range(de, ate);
  });

  const { fim: fimMes } = intervaloCompetencia(opts.competencia);
  // Extratos pagos a menos: o que faltou entra no próximo extrato do cliente,
  // até quitar. Os que já foram pra um rascunho entram de novo (recalcula).
  let saldosQuery = supabase
    .from("fechamentos")
    .select("id, tutor_id, competencia, itens, total_centavos, valor_pago_centavos, periodo_inicio, periodo_fim")
    .eq("petshop_id", petshopId)
    .eq("status", "pago")
    .not("valor_pago_centavos", "is", null)
    .lte("competencia", opts.competencia);
  saldosQuery =
    opts.rascunhoIds.length > 0
      ? saldosQuery.or(`saldo_levado_para.is.null,saldo_levado_para.in.(${opts.rascunhoIds.join(",")})`)
      : saldosQuery.is("saldo_levado_para", null);

  const [{ data: ags }, ativas, tutores, { data: congelados }, { data: futuros }, { data: saldos }, { data: pagasNoAsaas }] = await Promise.all([
    agsQuery,
    carregarAssinaturasAtivas(supabase, petshopId, fimCompetencia),
    carregarTutores(supabase, petshopId),
    // Extratos enviados ou pagos desta competência: a mensalidade que já
    // está num deles não entra de novo.
    supabase
      .from("fechamentos")
      .select("itens, status, enviado_em")
      .eq("petshop_id", petshopId)
      .eq("competencia", opts.competencia),
    // Atendimentos do plano que ainda vão acontecer neste mês: aparecem no
    // extrato com a data, como "agendado", sem valor.
    todasAsLinhas((de, ate) =>
      supabase
        .from("agendamentos")
        .select(SELECT_AGENDAMENTO)
        .eq("petshop_id", petshopId)
        .in("status", ["agendado", "confirmado"])
        .gte("inicio", opts.corte)
        .lt("inicio", fimMes)
        .order("inicio")
        .order("id")
        .range(de, ate)
    ),
    saldosQuery,
    // Mensalidades deste mês já pagas pelo Asaas (pelo vencimento): continuam
    // fora do extrato mesmo se a assinatura de lá for parada depois.
    supabase
      .from("cobrancas")
      .select("assinatura_id")
      .eq("petshop_id", petshopId)
      .eq("origem", "assinatura")
      .eq("status", "pago")
      .not("assinatura_id", "is", null)
      .gte("vencimento", opts.competencia.slice(0, 7) + "-01")
      .lte("vencimento", fimCompetencia),
  ]);

  const jaCobradas = new Set<string>();
  for (const c of pagasNoAsaas ?? []) if (c.assinatura_id) jaCobradas.add(c.assinatura_id);
  for (const f of congelados ?? []) {
    if (f.status !== "pago" && !f.enviado_em) continue;
    for (const i of (f.itens as ItemFechamento[]) ?? []) {
      if (i.tipo === "mensalidade" && i.assinaturaId) jaCobradas.add(i.assinaturaId);
    }
  }

  const fechamentos = calcularFechamentos({
    agendamentos: paraAgendamentos(ags as LinhaAgendamento[] | null),
    // Mensalidade cobrada pela assinatura recorrente do Asaas não entra no
    // extrato; a já paga lá está em jaCobradas.
    assinaturas: ativas.filter((a) => !jaCobradas.has(a.id) && !cobradaNoAsaasEm(a, opts.competencia)),
    competencia: opts.competencia,
  });

  // Só os do plano (coberto), e só pra quem já tem extrato: informativo.
  const futurosPlano = paraAgendamentos(futuros as LinhaAgendamento[] | null, true)
    .filter((a) => a.origem_plano || (a.servicosExtras ?? []).some((e) => e.assinaturaId))
    .map((a) => ({
      ...a,
      // Do agendado só entra o que o plano cobre; o resto é cobrado quando acontecer.
      servicosExtras: (a.servicosExtras ?? []).filter((e) => e.assinaturaId),
      adicionais: [],
    }));
  const itensFuturos = calcularFechamentos({ agendamentos: futurosPlano, assinaturas: [] }).map((f) => ({
    ...f,
    itens: f.itens.filter((i) => i.cobertoPlano),
  }));

  // Saldo de extrato anterior: linha própria, no começo do extrato.
  const saldosPorTutor = new Map<string, { itens: ItemFechamento[]; ids: string[] }>();
  for (const f of saldos ?? []) {
    const restante = f.total_centavos - (f.valor_pago_centavos ?? f.total_centavos);
    if (restante <= 0) continue;
    const atual = saldosPorTutor.get(f.tutor_id) ?? { itens: [], ids: [] };
    atual.itens.push({
      tipo: "saldo",
      descricao: descricaoSaldo(f, opts.competencia),
      // Só pra busca por pet no Financeiro: o resumo não agrupa saldo por pet.
      petNome: Array.from(
        new Set(((f.itens as ItemFechamento[]) ?? []).map((i) => i.petNome).filter(Boolean))
      ).join(", "),
      valorCentavos: restante,
      fechamentoOrigemId: f.id,
    });
    atual.ids.push(f.id);
    saldosPorTutor.set(f.tutor_id, atual);
  }
  for (const tutorId of saldosPorTutor.keys()) {
    if (!fechamentos.some((f) => f.tutorId === tutorId)) fechamentos.push({ tutorId, itens: [], totalCentavos: 0 });
  }

  return {
    pendencias: fechamentos.map((f) => {
      const agendamentoIds = Array.from(
        new Set(f.itens.flatMap((i) => (i.agendamentoId ? [i.agendamentoId] : [])))
      );
      const futurosDoTutor = itensFuturos.find((x) => x.tutorId === f.tutorId)?.itens ?? [];
      const saldo = saldosPorTutor.get(f.tutorId);
      const saldoCentavos = (saldo?.itens ?? []).reduce((s, i) => s + i.valorCentavos, 0);
      return {
        ...f,
        itens: [...(saldo?.itens ?? []), ...f.itens, ...futurosDoTutor],
        totalCentavos: f.totalCentavos + saldoCentavos,
        agendamentoIds,
        saldoIds: saldo?.ids ?? [],
      };
    }),
    tutores,
  };
}
