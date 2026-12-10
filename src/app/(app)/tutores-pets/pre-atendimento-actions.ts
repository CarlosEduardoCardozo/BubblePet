"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { acessoAtual, semPermissao } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";
import { appUrl } from "@/lib/app-url";
import { normalizePhoneBR } from "@/lib/phone";
import { mensagemErroBanco } from "@/lib/db-errors";
import { VALIDADE_DIAS } from "@/lib/pre-atendimento";
import { novoTokenFicha } from "@/lib/pre-atendimento-servidor";

const entrada = z.object({
  nome: z.string().trim().max(80, "Nome muito longo."),
  telefone: z.string().trim().max(30),
});

type Gerado = { error: string } | { success: true; link: string; telefone: string | null };

/** Cria uma ficha nova e devolve o link para mandar ao cliente. */
export async function gerarLinkPreAtendimento(dados: { nome: string; telefone: string }): Promise<Gerado> {
  const bloqueio = await semPermissao("clientes");
  if (bloqueio) return bloqueio;
  const acesso = await acessoAtual();
  if (!acesso) return { error: "Sessão expirada. Entre de novo." };

  const parsed = entrada.safeParse(dados);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  let telefone: string | null = null;
  if (parsed.data.telefone) {
    telefone = normalizePhoneBR(parsed.data.telefone);
    if (!telefone) return { error: "WhatsApp inválido. Use DDD + número, ex: (47) 99999-9999." };
  }

  const token = novoTokenFicha();
  const supabase = await createClient();
  const { error } = await supabase.from("pre_atendimentos").insert({
    petshop_id: acesso.petshopId,
    token,
    nome_cliente: parsed.data.nome || null,
    telefone,
    expira_em: new Date(Date.now() + VALIDADE_DIAS * 86_400_000).toISOString(),
    criado_por: acesso.userId,
  });
  if (error) return { error: mensagemErroBanco(error, { fallback: "Não foi possível gerar o link." }) };

  revalidatePath("/tutores-pets");
  return { success: true, link: `${await appUrl()}/pre-atendimento/${token}`, telefone };
}

/** Link de uma ficha ainda pendente (para copiar de novo). */
export async function linkDaFicha(id: string): Promise<{ error: string } | { success: true; link: string }> {
  const bloqueio = await semPermissao("clientes");
  if (bloqueio) return bloqueio;
  const supabase = await createClient();
  const { data } = await supabase.from("pre_atendimentos").select("token, status").eq("id", id).maybeSingle();
  if (!data || data.status !== "pendente") return { error: "Essa ficha não está mais pendente." };
  return { success: true, link: `${await appUrl()}/pre-atendimento/${data.token}` };
}

export async function cancelarFicha(id: string): Promise<{ error: string } | { success: true }> {
  const bloqueio = await semPermissao("clientes");
  if (bloqueio) return bloqueio;
  const supabase = await createClient();
  const { error } = await supabase
    .from("pre_atendimentos")
    .update({ status: "cancelado" })
    .eq("id", id)
    .eq("status", "pendente");
  if (error) return { error: mensagemErroBanco(error) };
  revalidatePath("/tutores-pets");
  return { success: true };
}
