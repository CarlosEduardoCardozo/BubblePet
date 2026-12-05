import { timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { processarEvento, type EventoAsaas } from "@/lib/asaas/webhook";
import { contaDoPetshop } from "@/lib/asaas/conta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mesmoToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Eventos de cobrança da conta Asaas do petshop. Autentica pelo token que
 * cadastramos no webhook (header asaas-access-token). O Asaas entrega pelo
 * menos uma vez: o id do evento evita processar duas vezes. Depois de
 * autenticado, responde 200 mesmo se o processamento falhar (o erro fica em
 * asaas_eventos) — senão o Asaas pausa a fila inteira.
 */
export async function POST(request: Request, { params }: { params: Promise<{ petshopId: string }> }) {
  const { petshopId } = await params;
  if (!UUID.test(petshopId)) return new Response("not found", { status: 404 });

  const admin = createAdminClient();
  const { data: conta } = await admin
    .from("petshop_asaas")
    .select("webhook_token, ambiente")
    .eq("petshop_id", petshopId)
    .maybeSingle();
  const token = request.headers.get("asaas-access-token") ?? "";
  if (!conta || !token || !mesmoToken(token, conta.webhook_token)) {
    return new Response("unauthorized", { status: 401 });
  }

  let evento: EventoAsaas;
  try {
    evento = (await request.json()) as EventoAsaas;
  } catch {
    return Response.json({ received: true });
  }
  if (!evento?.id || !evento.event) return Response.json({ received: true });

  const { data: novo } = await admin
    .from("asaas_eventos")
    .upsert(
      { id: evento.id, petshop_id: petshopId, evento: evento.event, payload: evento },
      { onConflict: "id", ignoreDuplicates: true }
    )
    .select("id");
  if (!novo || novo.length === 0) {
    // Já recebido: só reprocessa se da outra vez deu erro.
    const { data: anterior } = await admin.from("asaas_eventos").select("processado_em").eq("id", evento.id).maybeSingle();
    if (anterior?.processado_em) return Response.json({ received: true });
  }

  try {
    // A conta (chave) só é usada pra consultar o que o evento não traz, como reembolsos.
    const conexao = await contaDoPetshop(petshopId).catch(() => null);
    await processarEvento(petshopId, conta.ambiente, evento, conexao);
    await admin
      .from("asaas_eventos")
      .update({ processado_em: new Date().toISOString(), erro: null })
      .eq("id", evento.id);
    revalidatePath("/financeiro");
    revalidatePath("/caixa");
    revalidatePath("/agenda");
  } catch (e) {
    await admin
      .from("asaas_eventos")
      .update({ erro: e instanceof Error ? e.message : String(e) })
      .eq("id", evento.id);
  }
  return Response.json({ received: true });
}
