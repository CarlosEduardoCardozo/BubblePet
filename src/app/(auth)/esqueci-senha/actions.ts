"use server";

import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { appUrl, urlDaRequisicao } from "@/lib/app-url";

export type PedidoState = { error?: string; enviado?: boolean } | undefined;

const schema = z.object({ email: z.string().trim().toLowerCase().email("E-mail inválido") });

/**
 * Manda o link de redefinição de senha por e-mail (Supabase Auth). Usa o
 * fluxo "implicit": o link traz a sessão no próprio endereço, então funciona
 * mesmo se a pessoa pediu no computador e abriu o e-mail no celular. A
 * resposta é a mesma exista ou não a conta (não revela quem é cliente).
 */
export async function pedirRedefinicao(_prev: PedidoState, formData: FormData): Promise<PedidoState> {
  const parsed = schema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "E-mail inválido" };

  const base = (await urlDaRequisicao()) ?? (await appUrl());
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${base}/redefinir-senha`,
  });

  if (error) {
    console.error("Redefinição de senha falhou", error.status, error.message);
    if (error.status === 429 || /rate limit|seconds/i.test(error.message)) {
      return { error: "Muitos pedidos seguidos. Espere alguns minutos e tente de novo." };
    }
    // Erro de e-mail inexistente não deve aparecer; o resto vira mensagem genérica.
    if (!/not found|user/i.test(error.message)) {
      return { error: "Não foi possível enviar o e-mail agora. Tente de novo em instantes." };
    }
  }
  return { enviado: true };
}
