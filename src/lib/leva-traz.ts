/**
 * Leva e traz (beta): o motorista busca o pet em casa e entrega de volta.
 * Puro: roda no servidor e no navegador.
 */

export type LevaTraz = "busca" | "entrega" | "busca_entrega";

export const OPCOES_LEVA_TRAZ: { valor: LevaTraz | ""; label: string }[] = [
  { valor: "", label: "Não, o tutor traz e busca" },
  { valor: "busca", label: "Só buscar" },
  { valor: "entrega", label: "Só entregar" },
  { valor: "busca_entrega", label: "Buscar e entregar" },
];

export function lerLevaTraz(v: unknown): LevaTraz | null {
  return v === "busca" || v === "entrega" || v === "busca_entrega" ? v : null;
}

export function rotuloLevaTraz(v: LevaTraz | null): string {
  return OPCOES_LEVA_TRAZ.find((o) => o.valor === (v ?? ""))?.label ?? "";
}

export const temBusca = (v: LevaTraz | null) => v === "busca" || v === "busca_entrega";
export const temEntrega = (v: LevaTraz | null) => v === "entrega" || v === "busca_entrega";

/** Plano com um serviço de leva e traz ("Leva e traz gratuito", "Táxi dog"...). */
export function servicoEhLevaTraz(nome: string): boolean {
  return /leva\s*e\s*traz|t[aá]xi|transporte|busca\s*e\s*entrega/i.test(nome);
}

/** O que veio junto com o pet na busca (e tem que voltar na entrega). */
export const CHECKLIST_BUSCA = [
  { valor: "coleira", label: "Coleira" },
  { valor: "guia", label: "Guia" },
  { valor: "peitoral", label: "Peitoral" },
  { valor: "caixa", label: "Caixa de transporte" },
  { valor: "roupa", label: "Roupinha" },
  { valor: "brinquedo", label: "Brinquedo" },
  { valor: "remedio", label: "Remédio" },
] as const;
export const CHECKLIST_VALORES: string[] = CHECKLIST_BUSCA.map((c) => c.valor);
export function rotuloChecklist(v: string): string {
  return CHECKLIST_BUSCA.find((c) => c.valor === v)?.label ?? v;
}

/** Avisos ao tutor; cada pet escolhe quais recebe. */
export type AvisoLevaTraz = "a_caminho" | "buscado" | "saiu_entrega" | "entregue";
export const AVISOS_LEVA_TRAZ: { valor: AvisoLevaTraz; label: string; descricao: string }[] = [
  { valor: "a_caminho", label: "Motorista a caminho", descricao: "Quando o motorista sai para buscar" },
  { valor: "buscado", label: "Pet a caminho do petshop", descricao: "Depois de buscar, com a foto" },
  { valor: "saiu_entrega", label: "Saiu para entrega", descricao: "Quando o pet sai de volta para casa" },
  { valor: "entregue", label: "Pet entregue", descricao: "Na entrega, com a foto" },
];
export const TODOS_AVISOS: AvisoLevaTraz[] = AVISOS_LEVA_TRAZ.map((a) => a.valor);
export function lerAvisosPet(v: unknown): AvisoLevaTraz[] {
  if (!Array.isArray(v)) return TODOS_AVISOS;
  return v.filter((a): a is AvisoLevaTraz => TODOS_AVISOS.includes(a as AvisoLevaTraz));
}

/** Passos do motorista. Cada um grava um horário em agendamento_transporte. */
export type PassoBusca = "saiu" | "buscado" | "no_petshop" | "falhou";
export type PassoEntrega = "saiu" | "entregue" | "falhou";

export type Transporte = {
  enderecoOutro: string | null;
  buscaSaiuEm: string | null;
  buscadoEm: string | null;
  noPetshopEm: string | null;
  buscaFalhouEm: string | null;
  buscaChecklist: string[];
  buscaObservacao: string | null;
  entregaSaiuEm: string | null;
  entregueEm: string | null;
  entregaFalhouEm: string | null;
  recebidoPor: string | null;
  entregaObservacao: string | null;
  avisosEnviados: Partial<Record<AvisoLevaTraz, string>>;
};

export const TRANSPORTE_VAZIO: Transporte = {
  enderecoOutro: null,
  buscaSaiuEm: null,
  buscadoEm: null,
  noPetshopEm: null,
  buscaFalhouEm: null,
  buscaChecklist: [],
  buscaObservacao: null,
  entregaSaiuEm: null,
  entregueEm: null,
  entregaFalhouEm: null,
  recebidoPor: null,
  entregaObservacao: null,
  avisosEnviados: {},
};

export const COLUNAS_TRANSPORTE =
  "endereco_outro, busca_saiu_em, buscado_em, no_petshop_em, busca_falhou_em, busca_checklist, busca_observacao, entrega_saiu_em, entregue_em, entrega_falhou_em, recebido_por, entrega_observacao, avisos_enviados";

export function lerTransporte(row: Record<string, unknown> | null | undefined): Transporte {
  if (!row) return TRANSPORTE_VAZIO;
  const s = (k: string) => (typeof row[k] === "string" ? (row[k] as string) : null);
  return {
    enderecoOutro: s("endereco_outro"),
    buscaSaiuEm: s("busca_saiu_em"),
    buscadoEm: s("buscado_em"),
    noPetshopEm: s("no_petshop_em"),
    buscaFalhouEm: s("busca_falhou_em"),
    buscaChecklist: Array.isArray(row.busca_checklist) ? (row.busca_checklist as string[]) : [],
    buscaObservacao: s("busca_observacao"),
    entregaSaiuEm: s("entrega_saiu_em"),
    entregueEm: s("entregue_em"),
    entregaFalhouEm: s("entrega_falhou_em"),
    recebidoPor: s("recebido_por"),
    entregaObservacao: s("entrega_observacao"),
    avisosEnviados:
      row.avisos_enviados && typeof row.avisos_enviados === "object"
        ? (row.avisos_enviados as Partial<Record<AvisoLevaTraz, string>>)
        : {},
  };
}

export type EstadoBusca = "pendente" | "a_caminho" | "buscado" | "no_petshop" | "falhou";
/**
 * Situação da busca. Se o pet já está no petshop (etapa marcada no painel
 * do dia), já saiu para entrega ou foi entregue, a busca conta como feita —
 * mesmo que o motorista tenha pulado algum passo.
 */
export function estadoBusca(t: Transporte, etapa?: string | null): EstadoBusca {
  if (t.noPetshopEm || etapa || t.entregaSaiuEm || t.entregueEm) return "no_petshop";
  if (t.buscaFalhouEm) return "falhou";
  if (t.buscadoEm) return "buscado";
  if (t.buscaSaiuEm) return "a_caminho";
  return "pendente";
}

export type EstadoEntrega = "pendente" | "saiu" | "entregue" | "falhou";
export function estadoEntrega(t: Transporte): EstadoEntrega {
  if (t.entregueEm) return "entregue";
  if (t.entregaFalhouEm) return "falhou";
  if (t.entregaSaiuEm) return "saiu";
  return "pendente";
}

export const ROTULO_BUSCA: Record<EstadoBusca, string> = {
  pendente: "A buscar",
  a_caminho: "Indo buscar",
  buscado: "Pet no carro",
  no_petshop: "Chegou no petshop",
  falhou: "Não buscado",
};
export const ROTULO_ENTREGA: Record<EstadoEntrega, string> = {
  pendente: "A entregar",
  saiu: "Saiu para entrega",
  entregue: "Entregue",
  falhou: "Não entregue",
};

export type EnderecoTutor = {
  endereco: string | null;
  bairro: string | null;
  cidade: string | null;
  complemento: string | null;
  referencia: string | null;
};

/** "Rua X, 120 - Centro, Joinville": o que vai para o mapa. */
export function enderecoParaMapa(e: EnderecoTutor, outro?: string | null): string {
  if (outro?.trim()) return outro.trim();
  const rua = e.endereco?.trim() ?? "";
  if (!rua) return "";
  const resto = [e.bairro?.trim(), e.cidade?.trim()].filter(Boolean).join(", ");
  return resto ? `${rua} - ${resto}` : rua;
}

export function linkGoogleMaps(endereco: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(endereco)}`;
}

export function linkWaze(endereco: string): string {
  return `https://waze.com/ul?q=${encodeURIComponent(endereco)}&navigate=yes`;
}
