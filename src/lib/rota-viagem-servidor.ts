import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { DateTime } from "luxon";
import { COLUNAS_TRANSPORTE, lerTransporte, type Transporte } from "@/lib/leva-traz";
import { appUrl } from "@/lib/app-url";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  COLUNAS_VIAGEM,
  montarViagem,
  passagemFeita,
  posicaoAtual,
  type Lado,
  type LinhaViagem,
  type Passagens,
  type Ponto,
} from "@/lib/rota-mapa";

const ZONE = "America/Sao_Paulo";

type Um<T> = T | T[] | null | undefined;
function um<T>(v: Um<T>): T | undefined {
  return Array.isArray(v) ? v[0] : (v ?? undefined);
}

async function passagensDaViagem(
  supabase: SupabaseClient,
  petshopId: string,
  viagem: LinhaViagem
): Promise<{ passagens: Passagens; transportes: Map<string, Transporte> }> {
  const ids = viagem.paradas.flatMap((p) => p.agendamento_ids);
  const { data } = await supabase
    .from("agendamentos")
    .select(`id, status, etapa, agendamento_transporte(${COLUNAS_TRANSPORTE})`)
    .eq("petshop_id", petshopId)
    .in("id", ids);
  const passagens: Passagens = new Map();
  const transportes = new Map<string, Transporte>();
  for (const a of data ?? []) {
    const t = lerTransporte(um(a.agendamento_transporte as Um<Record<string, unknown>>));
    transportes.set(a.id, t);
    passagens.set(
      a.id,
      a.status === "cancelado" || a.status === "faltou" ? { feita: true, em: null } : passagemFeita(t, a.etapa, viagem.lado)
    );
  }
  return { passagens, transportes };
}

/** Previsão e link para o aviso "a caminho". Sem rota organizada, devolve vazio. */
export async function previsaoParaAviso(
  supabase: SupabaseClient,
  petshopId: string,
  agendamentoId: string,
  lado: Lado
): Promise<{ hora: string | null; link: string | null }> {
  const vazio = { hora: null, link: null };
  const { data } = await supabase
    .from("rota_viagens")
    .select(COLUNAS_VIAGEM)
    .eq("petshop_id", petshopId)
    .eq("dia", DateTime.now().setZone(ZONE).toISODate()!)
    .eq("lado", lado)
    .is("finalizada_em", null);
  const linha = ((data ?? []) as unknown as LinhaViagem[])
    .filter((v) => v.paradas.some((p) => p.agendamento_ids.includes(agendamentoId)))
    .sort((a, b) => Number(!!b.iniciada_em) - Number(!!a.iniciada_em))[0];
  if (!linha) return vazio;

  const { passagens } = await passagensDaViagem(supabase, petshopId, linha);
  const viagem = montarViagem(linha, passagens, new Date());
  const previsao = viagem.paradas.find((p) => p.agendamento_ids.includes(agendamentoId))?.previsao;
  if (!previsao) return vazio;
  // De 5 em 5 minutos: "por volta das 09:25".
  const exata = DateTime.fromISO(previsao).setZone(ZONE);
  const hora = exata.startOf("minute").plus({ minutes: (5 - (exata.minute % 5)) % 5 }).toFormat("HH:mm");

  // Sem a rota iniciada não há posição para acompanhar.
  if (!linha.iniciada_em) return { hora, link: null };
  await supabase
    .from("rota_rastreios")
    .upsert(
      { petshop_id: petshopId, viagem_id: linha.id, agendamento_id: agendamentoId },
      { onConflict: "viagem_id,agendamento_id", ignoreDuplicates: true }
    );
  const { data: rastreio } = await supabase
    .from("rota_rastreios")
    .select("token")
    .eq("viagem_id", linha.id)
    .eq("agendamento_id", agendamentoId)
    .maybeSingle();
  return { hora, link: rastreio ? `${await appUrl()}/acompanhar/${rastreio.token}` : null };
}

export type Acompanhamento =
  | { estado: "encerrado" }
  | { estado: "concluido"; lado: Lado; petshopNome: string; petNome: string }
  | {
      estado: "ativo";
      lado: Lado;
      petshopNome: string;
      petNome: string;
      motorista: string | null;
      previsao: string | null;
      paradasAntes: number;
      destino: Ponto;
      posicao: Ponto | null;
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * O que o tutor vê pelo link. Só o pet dele: nada sobre os outros endereços,
 * e a posição do motorista só enquanto ele está a caminho desta parada.
 */
export async function acompanharPorToken(token: string): Promise<Acompanhamento> {
  if (!UUID.test(token)) return { estado: "encerrado" };
  const admin = createAdminClient();
  const { data: rastreio } = await admin
    .from("rota_rastreios")
    .select("petshop_id, viagem_id, agendamento_id")
    .eq("token", token)
    .maybeSingle();
  if (!rastreio) return { estado: "encerrado" };

  const [{ data: v }, { data: ag }, { data: petshop }] = await Promise.all([
    admin.from("rota_viagens").select(COLUNAS_VIAGEM).eq("id", rastreio.viagem_id).eq("petshop_id", rastreio.petshop_id).maybeSingle(),
    admin.from("agendamentos").select("pets(nome)").eq("id", rastreio.agendamento_id).eq("petshop_id", rastreio.petshop_id).maybeSingle(),
    admin.from("petshops").select("nome").eq("id", rastreio.petshop_id).maybeSingle(),
  ]);
  const linha = v as unknown as LinhaViagem | null;
  if (!linha || !ag || linha.dia !== DateTime.now().setZone(ZONE).toISODate()) return { estado: "encerrado" };

  const petshopNome = petshop?.nome ?? "";
  const petNome = um(ag.pets as Um<{ nome: string }>)?.nome ?? "seu pet";
  const { passagens, transportes } = await passagensDaViagem(admin, rastreio.petshop_id, {
    ...linha,
    // Reorganizar pode ter tirado este pet da lista; ainda assim vale o estado dele.
    paradas: [...linha.paradas, { agendamento_ids: [rastreio.agendamento_id] } as LinhaViagem["paradas"][number]],
  });
  const t = transportes.get(rastreio.agendamento_id);
  if (!t) return { estado: "encerrado" };
  const deuCerto = linha.lado === "busca" ? !!(t.buscadoEm ?? t.noPetshopEm) : !!t.entregueEm;
  if (deuCerto) return { estado: "concluido", lado: linha.lado, petshopNome, petNome };

  const saiu = linha.lado === "busca" ? t.buscaSaiuEm : t.entregaSaiuEm;
  if (passagens.get(rastreio.agendamento_id)?.feita || !saiu || !linha.iniciada_em || linha.finalizada_em) {
    return { estado: "encerrado" };
  }

  const agora = new Date();
  const viagem = montarViagem(linha, passagens, agora);
  const i = viagem.paradas.findIndex((p) => p.agendamento_ids.includes(rastreio.agendamento_id));
  if (i < 0) return { estado: "encerrado" };
  const { data: motorista } = linha.motorista_id
    ? await admin.from("perfis").select("nome").eq("id", linha.motorista_id).eq("petshop_id", rastreio.petshop_id).maybeSingle()
    : { data: null };
  return {
    estado: "ativo",
    lado: linha.lado,
    petshopNome,
    petNome,
    motorista: motorista?.nome?.trim().split(/\s+/)[0] ?? null,
    previsao: viagem.paradas[i].previsao,
    paradasAntes: viagem.paradas.slice(0, i).filter((p) => !p.feita).length,
    destino: { lat: viagem.paradas[i].lat, lng: viagem.paradas[i].lng },
    posicao: posicaoAtual(linha, agora),
  };
}
