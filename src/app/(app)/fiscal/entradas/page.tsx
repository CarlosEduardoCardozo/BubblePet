import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { acessoAtual } from "@/lib/acesso";
import { sincronizarSeAntiga } from "@/lib/fiscal/recebidas";
import { EntradasView, type NotaRecebidaLinha, type ProdutoOpcao } from "./EntradasView";

export const metadata = { title: "Entrada de notas · BubblePet" };

export default async function EntradasPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams;
  const supabase = await createClient();
  const { data: cfg } = await supabase
    .from("petshop_fiscal")
    .select("liberado, recebe_nfe, sincronizado_em, nfe_recebimento_desde, nfe_recebidas_sincronizado_em")
    .maybeSingle();
  if (!cfg?.liberado) redirect("/configuracoes/fiscal");

  // Sem retorno da Focus (ex.: em teste local), busca ao abrir, no máximo a cada meia hora.
  let ultimaBusca = cfg.nfe_recebidas_sincronizado_em as string | null;
  const acesso = await acessoAtual();
  if (acesso && cfg.recebe_nfe && cfg.sincronizado_em) ultimaBusca = await sincronizarSeAntiga(acesso.petshopId, ultimaBusca);

  const filtro = status === "lancada" || status === "ignorada" || status === "todas" ? status : "pendente";
  let query = supabase
    .from("notas_recebidas")
    .select(
      "id, chave, numero, serie, emitente_nome, emitente_documento, valor_centavos, data_emissao, situacao, manifestacao, tipo_nfe, status_entrada, entrada_em"
    )
    .order("data_emissao", { ascending: false })
    .limit(300);
  if (filtro !== "todas") query = query.eq("status_entrada", filtro);
  const [{ data: notas }, { data: produtos }, { count: pendentes }] = await Promise.all([
    query,
    supabase.from("produtos").select("id, nome, marca, unidade, ativo").order("nome"),
    supabase.from("notas_recebidas").select("id", { count: "exact", head: true }).eq("status_entrada", "pendente"),
  ]);

  return (
    <EntradasView
      notas={(notas ?? []) as NotaRecebidaLinha[]}
      produtos={(produtos ?? []) as ProdutoOpcao[]}
      filtro={filtro}
      pendentes={pendentes ?? 0}
      ligado={!!cfg.recebe_nfe}
      cadastrado={!!cfg.sincronizado_em}
      desde={cfg.nfe_recebimento_desde as string | null}
      ultimaBusca={ultimaBusca}
    />
  );
}
