import { createClient } from "@/lib/supabase/server";
import { VendasView, type ProdutoVenda, type VendaLista, type NotaResumo } from "./VendasView";
import { todasAsLinhas } from "@/lib/supabase/paginar";

export const metadata = { title: "Vendas · BubblePet" };

type Um<T> = T | T[] | null | undefined;
function um<T>(v: Um<T>): T | undefined {
  return Array.isArray(v) ? v[0] : (v ?? undefined);
}

export default async function VendasPage() {
  const supabase = await createClient();
  const [{ data: produtos }, { data: tutores }, { data: metodos }, { data: vendas }, { data: fiscal }] = await Promise.all([
    supabase
      .from("produtos")
      .select("id, nome, marca, conteudo, quantidade, unidade, preco_centavos, ncm")
      .eq("ativo", true)
      .order("nome"),
    // O banco corta em 1000 mesmo com .limit maior: lê em páginas.
    todasAsLinhas((de, ate) =>
      supabase.from("tutores").select("id, nome, cpf, telefone").eq("ativo", true).order("nome").order("id").range(de, ate)
    ),
    supabase.from("metodos_pagamento").select("id, descricao, tipo, max_parcelas").eq("ativo", true).order("descricao"),
    supabase
      .from("vendas")
      .select(
        "id, criado_em, status, total_centavos, desconto_centavos, cliente_nome, cliente_documento, parcelas, tutores(nome, cpf), metodos_pagamento(descricao), venda_itens(descricao, quantidade, total_centavos), notas_fiscais(id, tipo, status, numero, url_pdf, mensagem, criado_em)"
      )
      .order("criado_em", { ascending: false })
      .limit(60),
    supabase.from("petshop_fiscal").select("liberado, habilita_nfce, habilita_nfe, sincronizado_em").maybeSingle(),
  ]);

  const lista: VendaLista[] = (vendas ?? []).map((v) => {
    const tutor = um(v.tutores as Um<{ nome: string; cpf: string | null }>);
    const notas = ((v.notas_fiscais as unknown as NotaResumo[]) ?? []).sort((a, b) => b.criado_em.localeCompare(a.criado_em));
    return {
      id: v.id,
      criadoEm: v.criado_em,
      status: v.status as "concluida" | "cancelada",
      totalCentavos: v.total_centavos,
      descontoCentavos: v.desconto_centavos,
      cliente: v.cliente_nome || tutor?.nome || null,
      documento: v.cliente_documento || tutor?.cpf || null,
      metodo: um(v.metodos_pagamento as Um<{ descricao: string }>)?.descricao ?? null,
      parcelas: v.parcelas,
      itens: ((v.venda_itens as { descricao: string; quantidade: number | string; total_centavos: number }[]) ?? []).map((i) => ({
        descricao: i.descricao,
        quantidade: Number(i.quantidade),
        totalCentavos: i.total_centavos,
      })),
      notas,
    };
  });

  return (
    <VendasView
      produtos={(produtos ?? []).map(
        (p): ProdutoVenda => ({
          id: p.id,
          nome: [p.nome, p.marca, p.conteudo].filter(Boolean).join(" · "),
          estoque: Number(p.quantidade),
          unidade: p.unidade,
          precoCentavos: p.preco_centavos,
          temNcm: !!p.ncm,
        })
      )}
      tutores={(tutores ?? []).map((t) => ({ id: t.id, nome: t.nome, cpf: t.cpf, telefone: t.telefone }))}
      metodos={(metodos ?? []).map((m) => ({ id: m.id, descricao: m.descricao, tipo: m.tipo, maxParcelas: m.max_parcelas }))}
      vendas={lista}
      fiscal={{
        ativo: !!fiscal?.liberado && !!fiscal?.sincronizado_em,
        liberado: !!fiscal?.liberado,
        nfce: !!fiscal?.habilita_nfce,
        nfe: !!fiscal?.habilita_nfe,
      }}
    />
  );
}
