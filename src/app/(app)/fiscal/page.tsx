import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { NotasView, type NotaLinha } from "./NotasView";

export const metadata = { title: "Notas fiscais · BubblePet" };

export default async function FiscalNotasPage({ searchParams }: { searchParams: Promise<{ tipo?: string; status?: string }> }) {
  const { tipo, status } = await searchParams;
  const supabase = await createClient();
  const { data: cfg } = await supabase.from("petshop_fiscal").select("liberado, ambiente, sincronizado_em").maybeSingle();
  if (!cfg?.liberado) redirect("/configuracoes/fiscal");

  let query = supabase
    .from("notas_fiscais")
    .select(
      "id, tipo, status, ambiente, numero, serie, chave, tomador_nome, tomador_documento, valor_centavos, url_pdf, url_xml, url_consulta, mensagem, criado_em, cancelada_em, agendamento_id, fechamento_id, venda_id"
    )
    .order("criado_em", { ascending: false })
    .limit(200);
  if (tipo === "servico") query = query.in("tipo", ["nfse", "nfsen"]);
  else if (tipo === "nfce" || tipo === "nfe") query = query.eq("tipo", tipo);
  if (status) query = query.eq("status", status);
  const { data: notas } = await query;

  return (
    <NotasView
      notas={(notas ?? []) as NotaLinha[]}
      ambiente={cfg.ambiente as "homologacao" | "producao"}
      cadastrado={!!cfg.sincronizado_em}
      filtro={{ tipo: tipo ?? "", status: status ?? "" }}
    />
  );
}
