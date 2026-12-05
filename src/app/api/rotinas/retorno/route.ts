import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { executarRotinaRetorno } from "@/lib/retorno/enviar";
import { executarAvisosFidelidade } from "@/lib/fidelidade-avisos";
import { executarLembretes } from "@/lib/agenda/lembretes";
import { executarDisparos } from "@/lib/disparos";
import { executarAvisosAsaas } from "@/lib/asaas/avisos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function igual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Chamado a cada 5 minutos pelo pg_cron do banco (função
 * chamar_rotina_retorno). O segredo vive em `sistema_rotinas`, que só o
 * service role lê. Também avisa quem ganhou prêmio no cartão fidelidade e
 * manda os lembretes automáticos dos atendimentos.
 */
export async function POST(request: Request) {
  const recebido = request.headers.get("x-rotina-segredo") ?? "";
  const { data } = await createAdminClient().from("sistema_rotinas").select("segredo").eq("id", 1).maybeSingle();
  if (!data?.segredo || !recebido || !igual(recebido, data.segredo)) {
    return new Response("Não autorizado", { status: 401 });
  }

  const resumo = await executarRotinaRetorno();
  const fidelidade = await executarAvisosFidelidade();
  // Um lembrete com problema não pode derrubar o resto da rotina.
  const lembretes = await executarLembretes().catch((e) => {
    console.error("Falha nos lembretes automáticos", e);
    return null;
  });
  // Disparos em massa para leads (admin): poucos por rodada, dentro da janela de horário.
  const disparos = await executarDisparos().catch((e) => {
    console.error("Falha nos disparos para leads", e);
    return null;
  });
  // Aviso da mensalidade cobrada pelo Asaas, perto do vencimento.
  const asaas = await executarAvisosAsaas().catch((e) => {
    console.error("Falha nos avisos de mensalidade do Asaas", e);
    return null;
  });
  return Response.json({ ...resumo, fidelidade, lembretes, disparos, asaas });
}
