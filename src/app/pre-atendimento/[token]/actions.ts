"use server";

import { revalidatePath } from "next/cache";
import { fichaSchema } from "@/lib/pre-atendimento";
import { responderFicha } from "@/lib/pre-atendimento-servidor";

export async function enviarFicha(token: string, dados: unknown): Promise<{ ok: true } | { ok: false; erro: string }> {
  const parsed = fichaSchema.safeParse(dados);
  if (!parsed.success) return { ok: false, erro: parsed.error.issues[0]?.message ?? "Confira os dados da ficha." };

  const resultado = await responderFicha(token, parsed.data);
  if (!resultado.ok) return resultado;

  revalidatePath("/tutores-pets");
  revalidatePath("/agenda");
  return { ok: true };
}
