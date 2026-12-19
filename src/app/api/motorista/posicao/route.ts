import { z } from "zod";
import { acessoAtual, pode } from "@/lib/acesso";
import { createClient } from "@/lib/supabase/server";

const schema = z.object({
  viagemId: z.string().uuid(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

/** O celular do motorista manda a posição enquanto a rota dele está aberta. */
export async function POST(request: Request) {
  const acesso = await acessoAtual();
  if (!acesso || (!pode(acesso, "motorista") && !pode(acesso, "agenda"))) {
    return Response.json({ error: "Sem acesso." }, { status: 401 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Dados inválidos." }, { status: 400 });
  const { viagemId, lat, lng } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("rota_viagens")
    .update({ posicao_lat: lat, posicao_lng: lng, posicao_em: new Date().toISOString() })
    .eq("id", viagemId)
    .eq("motorista_id", acesso.userId)
    .not("iniciada_em", "is", null)
    .is("finalizada_em", null)
    .select("id");
  if (error) return Response.json({ error: "Não foi possível salvar." }, { status: 500 });
  return Response.json({ ativa: (data?.length ?? 0) > 0 });
}
