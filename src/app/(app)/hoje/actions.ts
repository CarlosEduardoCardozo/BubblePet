"use server";

import { revalidatePath } from "next/cache";
import { semPermissao } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { getCurrentPetshopId } from "@/lib/supabase/petshop";
import { mensagemErroBanco } from "@/lib/db-errors";
import { enviarMensagemWhatsapp } from "@/lib/whatsapp";
import { templatePetPronto } from "@/lib/whatsapp-templates";
import { lerEtapa, type Etapa } from "@/lib/painel-dia";
import { cartaoDoTutor } from "@/lib/fidelidade-carregar";
import { frasePrograma } from "@/lib/fidelidade";
import { lerLevaTraz, temEntrega } from "@/lib/leva-traz";
import { carregarPainelDoDia, type DadosPainel } from "./carregar";

type Um<T> = T | T[] | null | undefined;
function um<T>(v: Um<T>): T | undefined {
  return Array.isArray(v) ? v[0] : (v ?? undefined);
}

/**
 * Atualização automática do painel: só os cartões do dia, sem recarregar a
 * página inteira (menu, perfil, vídeos de ajuda...).
 */
export async function atualizarPainelDoDia(): Promise<DadosPainel | { error: string }> {
  const bloqueio = await semPermissao("agenda");
  if (bloqueio) return bloqueio;
  return carregarPainelDoDia(await createClient());
}

export type ResultadoEtapa =
  | { error: string }
  | { success: true; aviso: "enviado" | "ja_avisado" | "whatsapp_off" | "nao_avisar" | "leva_traz" | null; erroAviso?: string };

/**
 * Leva o atendimento pra uma etapa (null = volta pra "Aguardando").
 * Pronto → manda o "pode buscar" (uma vez só). Entregue → concluído.
 */
export async function mudarEtapa(id: string, etapaRaw: Etapa | null, avisarTutor: boolean): Promise<ResultadoEtapa> {
  const bloqueio = await semPermissao("agenda");
  if (bloqueio) return bloqueio;
  const etapa = etapaRaw === null ? null : lerEtapa(etapaRaw);
  if (etapaRaw !== null && !etapa) return { error: "Etapa inválida." };

  const supabase = await createClient();
  const petshopId = await getCurrentPetshopId(supabase);
  const { data: ag, error: erroAg } = await supabase
    .from("agendamentos")
    .select("id, status, pronto_avisado_em, leva_traz, pets(nome, tutores(id, nome, telefone)), servicos(nome)")
    .eq("id", id)
    .maybeSingle();
  if (erroAg || !ag) return { error: "Atendimento não encontrado." };

  const mudanca: Record<string, unknown> = { etapa, etapa_em: etapa ? new Date().toISOString() : null };
  if (etapa === "entregue") mudanca.status = "concluido";
  // Voltou de "entregue": deixa de contar como concluído.
  else if (ag.status === "concluido") mudanca.status = "confirmado";
  // Quem chegou está confirmado na prática.
  if (etapa && ag.status === "agendado") mudanca.status = "confirmado";

  const { error } = await supabase.from("agendamentos").update(mudanca).eq("id", id);
  if (error) return { error: mensagemErroBanco(error) };

  let aviso: "enviado" | "ja_avisado" | "whatsapp_off" | "nao_avisar" | "leva_traz" | null = null;
  let erroAviso: string | undefined;
  if (etapa === "pronto") {
    // Quem volta pelo leva e traz não recebe o "pode vir buscar": o motorista avisa na saída.
    if (temEntrega(lerLevaTraz(ag.leva_traz))) aviso = "leva_traz";
    else if (!avisarTutor) aviso = "nao_avisar";
    else if (ag.pronto_avisado_em) aviso = "ja_avisado";
    else {
      const pet = um(ag.pets as Um<{ nome: string; tutores: Um<{ id: string; nome: string; telefone: string }> }>);
      const tutor = um(pet?.tutores);
      const servico = um(ag.servicos as Um<{ nome: string }>);
      const { data: petshop } = await supabase
        .from("petshops")
        .select("nome, endereco, modelos_mensagem, whatsapp_status")
        .eq("id", petshopId)
        .single();
      if (petshop?.whatsapp_status !== "conectado" || !tutor) aviso = "whatsapp_off";
      else {
        // O cartão fidelidade vai junto; se a conta falhar, a mensagem sai sem ele.
        const fidelidade = await cartaoDoTutor(supabase, petshopId, tutor.id)
          .then(({ config, cartao }) => frasePrograma(config, cartao))
          .catch(() => "");
        const r = await enviarMensagemWhatsapp({
          petshopId,
          tutorId: tutor.id,
          numeroE164: tutor.telefone,
          tipo: "pet_pronto",
          texto: templatePetPronto({
            petshop: { nome: petshop.nome, endereco: petshop.endereco, modelos: petshop.modelos_mensagem },
            tutorNome: tutor.nome,
            petNome: pet?.nome ?? "seu pet",
            servicoNome: servico?.nome ?? "banho",
            fidelidade,
          }),
        });
        if (r.ok) {
          aviso = "enviado";
          await supabase.from("agendamentos").update({ pronto_avisado_em: new Date().toISOString() }).eq("id", id);
        } else {
          erroAviso = r.erro;
        }
      }
    }
  }

  revalidatePath("/hoje");
  revalidatePath("/agenda");
  revalidatePath("/dashboard");
  return { success: true, aviso, erroAviso };
}

/** O tutor não trouxe o pet. */
export async function marcarFaltou(id: string): Promise<{ error: string } | { success: true }> {
  const bloqueio = await semPermissao("agenda");
  if (bloqueio) return bloqueio;
  const supabase = await createClient();
  const { error } = await supabase.from("agendamentos").update({ status: "faltou", etapa: null, etapa_em: null }).eq("id", id);
  if (error) return { error: mensagemErroBanco(error) };
  revalidatePath("/hoje");
  revalidatePath("/agenda");
  return { success: true };
}
