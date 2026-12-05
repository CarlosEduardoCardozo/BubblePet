import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { reconsultar } from "@/lib/fiscal/notas";
import { sincronizarRecebidas } from "@/lib/fiscal/recebidas";
import type { Ambiente, TipoNota } from "@/lib/fiscal/focus";
import type { StatusNota } from "@/lib/fiscal/montar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Retorno da Focus quando uma nota assíncrona (NFS-e, NF-e) muda de status.
 * O segredo vem no endereço e no cabeçalho Authorization. O corpo só serve
 * para achar a nota: o status vale o que a consulta à Focus devolver.
 */
export async function POST(request: Request, { params }: { params: Promise<{ segredo: string }> }) {
  const { segredo } = await params;
  if (!/^[0-9a-f]{40,80}$/.test(segredo)) return new Response("ok", { status: 200 });

  const admin = createAdminClient();
  const { data: seg } = await admin
    .from("petshop_fiscal_segredos")
    .select("petshop_id, webhook_segredo")
    .eq("webhook_segredo", segredo)
    .maybeSingle();
  if (!seg) return new Response("ok", { status: 200 });

  const auth = request.headers.get("authorization");
  if (auth && auth !== segredo && auth !== `Basic ${segredo}`) {
    // Cabeçalho diferente: ainda assim só reconsulta (o status vem da Focus).
    console.warn("Retorno da Focus com Authorization diferente do registrado.");
  }

  let corpo: Record<string, unknown> = {};
  try {
    corpo = (await request.json()) as Record<string, unknown>;
  } catch {
    return new Response("ok", { status: 200 });
  }
  // NF-e de fornecedor (manifestação): busca as novas na Focus.
  if (typeof corpo.chave_nfe === "string" && typeof corpo.ref !== "string") {
    await sincronizarRecebidas(seg.petshop_id);
    revalidatePath("/fiscal/entradas");
    return new Response("ok", { status: 200 });
  }

  const ref = typeof corpo.ref === "string" ? corpo.ref : null;
  if (!ref) return new Response("ok", { status: 200 });

  const { data: nota } = await admin
    .from("notas_fiscais")
    .select("id, petshop_id, tipo, ref, ambiente, status")
    .eq("ref", ref)
    .eq("petshop_id", seg.petshop_id)
    .maybeSingle();
  if (!nota) return new Response("ok", { status: 200 });

  await reconsultar(
    nota as { id: string; petshop_id: string; tipo: TipoNota; ref: string; ambiente: Ambiente; status: StatusNota }
  );
  revalidatePath("/fiscal");
  return new Response("ok", { status: 200 });
}
