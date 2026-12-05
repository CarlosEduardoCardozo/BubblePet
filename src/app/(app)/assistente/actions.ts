"use server";

import { z } from "zod";
import { acessoAtual, pode } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { IaIndisponivel, iaDisponivel } from "@/lib/ia/openai";
import { conversarComAgente, transcreverAudio } from "@/lib/assistente/agente";
import { montarContexto } from "@/lib/assistente/ferramentas";
import type { Fala, Proposta, RespostaAssistente } from "@/lib/assistente/tipos";
import {
  createAgendamento,
  createAgendamentoComPlano,
  criarClienteEPet,
  moverAgendamento,
  updateAgendamentoStatus,
} from "../agenda/actions";
import { mudarEtapa } from "../hoje/actions";

const falasSchema = z
  .array(z.object({ papel: z.enum(["usuario", "assistente"]), texto: z.string().max(6000) }))
  .min(1)
  .max(40);

export async function conversarAssistente(falas: Fala[]): Promise<RespostaAssistente> {
  const acesso = await acessoAtual();
  if (!acesso) return { error: "Sessão expirada. Entre de novo." };
  if (!pode(acesso, "agenda") && !pode(acesso, "clientes")) return { error: "O assistente cuida da agenda e dos cadastros, e seu usuário não tem essas áreas." };
  if (!iaDisponivel()) return { error: "A IA não está configurada (falta OPENAI_API_KEY)." };
  const parsed = falasSchema.safeParse(falas);
  if (!parsed.success || parsed.data.at(-1)?.papel !== "usuario") return { error: "Mensagem inválida." };

  try {
    const supabase = await createClient();
    const ctx = await montarContexto(supabase, acesso);
    const r = await conversarComAgente(parsed.data, ctx);
    return { success: true, texto: r.texto, proposta: r.proposta };
  } catch (e) {
    return { error: e instanceof IaIndisponivel || e instanceof Error ? e.message : "A IA não respondeu." };
  }
}

/** Áudio gravado no navegador → texto. */
export async function transcreverAssistente(form: FormData): Promise<{ error: string } | { success: true; texto: string }> {
  const acesso = await acessoAtual();
  if (!acesso) return { error: "Sessão expirada. Entre de novo." };
  const arquivo = form.get("audio");
  if (!(arquivo instanceof Blob) || arquivo.size === 0) return { error: "Não chegou áudio." };
  if (arquivo.size > 10 * 1024 * 1024) return { error: "Áudio longo demais. Fale em até um minuto." };
  try {
    const nome = arquivo instanceof File && arquivo.name ? arquivo.name : "pedido.webm";
    const texto = await transcreverAudio(arquivo, nome);
    if (!texto) return { error: "Não ouvi nada. Tente de novo mais perto do microfone." };
    return { success: true, texto };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Falha ao transcrever." };
  }
}

/**
 * Executa a proposta confirmada pelo usuário. A proposta vem do navegador,
 * então passa pelas mesmas ações das telas, que conferem permissão,
 * lotação do horário, plano e dados.
 */
export async function confirmarProposta(
  p: Proposta
): Promise<{ error: string } | { success: true; mensagem: string; aviso?: string }> {
  switch (p?.tipo) {
    case "agendar": {
      const form = new FormData();
      form.set("pet_id", p.petId);
      form.set("servico_id", p.servicoId);
      form.set("inicio", p.inicioISO);
      form.set("observacoes", (p.observacoes ?? "").slice(0, 500));
      form.set("adicionais", "[]");
      form.set("servicos_extras", "[]");
      form.set("repetir", "nao");
      if (p.avisarTutor) form.set("avisar", "on");
      const r = p.usarPlano ? await createAgendamentoComPlano(form) : await createAgendamento(form);
      if ("error" in r) return r;
      return { success: true, mensagem: `Agendado: ${p.petNome}, ${p.servicoNome}.`, aviso: r.avisos?.[0] };
    }
    case "remarcar": {
      const r = await moverAgendamento(p.agendamentoId, p.paraISO);
      return "error" in r ? r : { success: true, mensagem: `${p.petNome} remarcado.` };
    }
    case "cancelar": {
      const r = await updateAgendamentoStatus(p.agendamentoId, "cancelado");
      return "error" in r ? r : { success: true, mensagem: `Atendimento do ${p.petNome} cancelado.` };
    }
    case "cadastrar": {
      const r = await criarClienteEPet({
        tutorId: p.tutorId ?? "",
        tutorNome: p.tutorNome,
        tutorTelefone: p.tutorTelefone,
        petNome: p.petNome,
        especie: p.especie,
        porte: p.porte,
      });
      return "error" in r ? r : { success: true, mensagem: `${p.petNome} cadastrado para ${r.pet.tutorNome}.` };
    }
    case "etapa": {
      const r = await mudarEtapa(p.agendamentoId, p.etapa, p.avisarTutor);
      if ("error" in r) return r;
      const aviso =
        r.aviso === "enviado" ? "Tutor avisado no WhatsApp." : r.erroAviso ? `O aviso não saiu: ${r.erroAviso}` : undefined;
      return { success: true, mensagem: `${p.petNome}: etapa atualizada.`, aviso };
    }
  }
  return { error: "Proposta inválida." };
}
