import { redirect } from "next/navigation";
import { DateTime } from "luxon";
import { acessoAtual, pode } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { getCurrentPetshopId } from "@/lib/supabase/petshop";
import { lerEtapa } from "@/lib/painel-dia";
import { lerAdicionais } from "@/lib/adicionais";
import { COLUNAS_TRANSPORTE, lerAvisosPet, lerLevaTraz, lerTransporte } from "@/lib/leva-traz";
import { MotoristaView, type ParadaMotorista } from "./MotoristaView";
import { lerMapa, rotaDoAgendamento, rotasDoDia, type Rota } from "@/lib/rotas";
import { COLUNAS_VIAGEM, montarViagem, passagemFeita, posicaoAtual, type LinhaViagem, type Passagens } from "@/lib/rota-mapa";
import { todasAsLinhas } from "@/lib/supabase/paginar";

export const metadata = { title: "Leva e traz · BubblePet" };

const ZONE = "America/Sao_Paulo";

type Um<T> = T | T[] | null | undefined;
function um<T>(v: Um<T>): T | undefined {
  return Array.isArray(v) ? v[0] : (v ?? undefined);
}

type PetLinha = {
  nome: string;
  especie: string | null;
  raca: string | null;
  porte: string | null;
  observacoes: string | null;
  avisos_leva_traz: string[] | null;
  tutores: Um<{
    nome: string;
    telefone: string;
    endereco: string | null;
    bairro: string | null;
    cidade: string | null;
    complemento: string | null;
    referencia: string | null;
    observacoes: string | null;
    rota_id: string | null;
  }>;
};

export default async function MotoristaPage({ searchParams }: { searchParams: Promise<{ dia?: string }> }) {
  const acesso = await acessoAtual();
  if (!acesso) redirect("/login");
  if (!pode(acesso, "motorista") && !pode(acesso, "agenda")) redirect("/dashboard?sem_acesso=motorista");

  const { dia: diaParam } = await searchParams;
  const hoje = DateTime.now().setZone(ZONE).startOf("day");
  const pedido = diaParam ? DateTime.fromISO(diaParam, { zone: ZONE }).startOf("day") : hoje;
  const dia = pedido.isValid ? pedido : hoje;

  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase);
  const [{ data: ags }, { data: petshop }, { data: rotas }, { data: mapa }, { data: petsLista }, { data: servicosLista }, { data: viagensLista }, { data: ultimaViagem }] = await Promise.all([
    supabase
      .from("agendamentos")
      .select(
        `id, inicio, fim, status, etapa, leva_traz, rota_id, observacoes, adicionais, pago_em, fechamentos(status, enviado_em), servicos(nome), pets(nome, especie, raca, porte, observacoes, avisos_leva_traz, tutores(nome, telefone, endereco, bairro, cidade, complemento, referencia, observacoes, rota_id)), agendamento_transporte(${COLUNAS_TRANSPORTE}), agendamento_midias(id, caminho, tipo, momento, criado_em)`
      )
      .not("leva_traz", "is", null)
      .gte("inicio", dia.toUTC().toISO()!)
      .lt("inicio", dia.plus({ days: 1 }).toUTC().toISO()!)
      .not("status", "in", "(cancelado,faltou)")
      .order("inicio"),
    supabase.from("petshops").select("whatsapp_status, endereco").eq("id", petshopId).single(),
    supabase.from("rotas").select("id, nome, cor, ordem, dias_semana").eq("ativo", true).order("ordem"),
    supabase.from("rota_bairros").select("bairro_chave, rota_id"),
    // O banco corta em 1000 mesmo com .limit maior: lê em páginas.
    todasAsLinhas((de, ate) =>
      supabase.from("pets").select("id, nome, tutores!inner(nome, ativo)").eq("ativo", true).order("nome").order("id").range(de, ate)
    ),
    supabase
      .from("servicos")
      .select("id, nome, preco_centavos, preco_pequeno_centavos, preco_medio_centavos, preco_grande_centavos")
      .eq("ativo", true)
      .order("nome"),
    supabase.from("rota_viagens").select(COLUNAS_VIAGEM).eq("dia", dia.toISODate()!),
    // Partida e volta já vêm preenchidas com as da última rota.
    supabase.from("rota_viagens").select("partida, chegada").order("calculada_em", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const listaRotas = (rotas ?? []) as Rota[];
  const mapaBairros = lerMapa(mapa);

  const paradas: ParadaMotorista[] = (ags ?? []).map((a) => {
    const pet = um(a.pets as Um<PetLinha>);
    const tutor = um(pet?.tutores);
    const midias = ((a.agendamento_midias as unknown as { id: string; caminho: string; tipo: "foto" | "video"; momento: string; criado_em: string }[]) ?? [])
      .filter((m) => m.momento === "busca" || m.momento === "entrega")
      .sort((x, y) => x.criado_em.localeCompare(y.criado_em))
      .map((m) => ({ id: m.id, caminho: m.caminho, tipo: m.tipo, momento: m.momento as "busca" | "entrega" }));
    return {
      id: a.id,
      inicio: a.inicio,
      status: a.status,
      etapa: lerEtapa(a.etapa),
      levaTraz: lerLevaTraz(a.leva_traz)!,
      servicoNome: um(a.servicos as Um<{ nome: string }>)?.nome ?? "Atendimento",
      observacaoAgendamento: a.observacoes,
      adicionais: (() => {
        const r = lerAdicionais(a.adicionais);
        return r.ok ? r.adicionais : [];
      })(),
      vendaBloqueada: (() => {
        if (a.pago_em) return "Já recebido no caixa";
        const f = um(a.fechamentos as Um<{ status: string; enviado_em: string | null }>);
        if (f && (f.status === "pago" || f.enviado_em)) return "Já cobrado no extrato";
        return null;
      })(),
      pet: {
        nome: pet?.nome ?? "Pet",
        especie: pet?.especie ?? null,
        raca: pet?.raca ?? null,
        porte: pet?.porte ?? null,
        observacoes: pet?.observacoes ?? null,
        avisos: lerAvisosPet(pet?.avisos_leva_traz),
      },
      tutor: {
        nome: tutor?.nome ?? "",
        telefone: tutor?.telefone ?? "",
        observacoes: tutor?.observacoes ?? null,
        endereco: {
          endereco: tutor?.endereco ?? null,
          bairro: tutor?.bairro ?? null,
          cidade: tutor?.cidade ?? null,
          complemento: tutor?.complemento ?? null,
          referencia: tutor?.referencia ?? null,
        },
      },
      transporte: lerTransporte(um(a.agendamento_transporte as Um<Record<string, unknown>>)),
      midias,
      rota: rotaDoAgendamento(
        (a.rota_id as string | null) ?? null,
        { bairro: tutor?.bairro ?? null, cidade: tutor?.cidade ?? null, rota_id: tutor?.rota_id ?? null },
        listaRotas,
        mapaBairros
      ),
    };
  });

  const agora = new Date();
  const viagens = ((viagensLista ?? []) as unknown as LinhaViagem[]).map((v) => {
    const passagens: Passagens = new Map(paradas.map((p) => [p.id, passagemFeita(p.transporte, p.etapa, v.lado)]));
    const viagem = montarViagem(v, passagens, agora);
    return posicaoAtual(v, agora) ? viagem : { ...viagem, posicao_lat: null, posicao_lng: null };
  });

  return (
    <MotoristaView
      viagens={viagens}
      usuarioId={acesso.userId}
      pontasRota={{
        partida: ultimaViagem?.partida ?? petshop?.endereco ?? "",
        chegada: ultimaViagem?.chegada ?? petshop?.endereco ?? "",
      }}
      paradas={paradas}
      petshopId={petshopId}
      dia={dia.toISODate()!}
      ehHoje={dia.hasSame(hoje, "day")}
      dataLonga={dia.setLocale("pt-BR").toFormat("cccc, d 'de' LLLL")}
      whatsappConectado={petshop?.whatsapp_status === "conectado"}
      temRotas={listaRotas.length > 0}
      rotas={rotasDoDia(listaRotas, dia.weekday)}
      petsParaParada={(petsLista ?? []).map((p) => ({
        id: p.id,
        nome: p.nome,
        tutor: (um(p.tutores as Um<{ nome: string }>)?.nome) ?? "",
      }))}
      servicos={servicosLista ?? []}
      podeConfigurarRotas={pode(acesso, "configuracoes")}
    />
  );
}
