/**
 * Rotas do leva e traz. Puro: servidor e navegador.
 * A rota de um cliente é a escolhida no cadastro dele ou, se não houver,
 * a rota ligada ao bairro dele (bairro normalizado).
 */

export type Rota = { id: string; nome: string; cor: string; ordem: number; dias_semana?: number[] | null };
export type MapaBairros = Record<string, string>; // bairro_chave → rota_id

export const SEM_ROTA: Rota = { id: "sem-rota", nome: "Sem rota", cor: "#94a3b8", ordem: 9999, dias_semana: [] };

export const DIAS_SEMANA = [
  { valor: 1, curto: "Seg" },
  { valor: 2, curto: "Ter" },
  { valor: 3, curto: "Qua" },
  { valor: 4, curto: "Qui" },
  { valor: 5, curto: "Sex" },
  { valor: 6, curto: "Sáb" },
  { valor: 7, curto: "Dom" },
];

export const CORES_ROTA = ["#7c3aed", "#0ea5e9", "#16a34a", "#f59e0b", "#ef4444", "#ec4899", "#14b8a6", "#64748b"];

const ABREVIACOES: [RegExp, string][] = [
  [/\bn\s*s(r?a)?\b/g, "nossa senhora"], // ns, n sra, nsa
  [/\bnsa\b/g, "nossa senhora"],
  [/\bnossa senho\b/g, "nossa senhora"],
  [/\bsra\b/g, "senhora"],
  [/\bsto\b/g, "santo"],
  [/\bsta\b/g, "santa"],
  [/\bs\b/g, "sao"],
  [/\bjd\b/g, "jardim"],
  [/\bvl\b/g, "vila"],
  [/\bpq\b/g, "parque"],
  [/\bres\b/g, "residencial"],
  [/\bbal\b/g, "balneario"],
];

/** "N. SRA. DE FATIMA" e "Nossa Senhora de Fátima" viram a mesma chave. */
export function chaveBairro(bairro: string | null | undefined): string {
  if (!bairro) return "";
  let s = bairro
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  for (const [re, troca] of ABREVIACOES) s = s.replace(re, troca);
  return s.replace(/\s+/g, " ").trim().slice(0, 80);
}

/** Cidade sem "Balneário"/"Bal." na frente: "Bal. Picarras" = "Balneário Piçarras" = "Piçarras". */
export function chaveCidade(cidade: string | null | undefined): string {
  return chaveBairro(cidade)
    .replace(/^balneario\s+/, "")
    .replace(/^bal\s+/, "")
    .trim();
}

/** Bairro + cidade ("centro|penha"); sem cidade, só o bairro. */
export function chaveLocal(bairro: string | null | undefined, cidade: string | null | undefined): string {
  const b = chaveBairro(bairro);
  if (!b) return "";
  const c = chaveCidade(cidade);
  return c ? `${b}|${c}`.slice(0, 80) : b;
}

type Cliente = { bairro: string | null; cidade?: string | null; rota_id: string | null };

/** Rota do cliente: a fixa do cadastro; senão a do bairro + cidade; senão a do bairro (ligações antigas). */
export function rotaDoCliente(cliente: Cliente, rotas: Rota[], mapa: MapaBairros): Rota {
  const porId = (id: string | null | undefined) => (id ? rotas.find((r) => r.id === id) : undefined);
  return (
    porId(cliente.rota_id) ??
    porId(mapa[chaveLocal(cliente.bairro, cliente.cidade)]) ??
    porId(mapa[chaveBairro(cliente.bairro)]) ??
    SEM_ROTA
  );
}

/** Rota de um atendimento: a escolhida nele; senão a do cliente. */
export function rotaDoAgendamento(rotaIdAgendamento: string | null | undefined, cliente: Cliente, rotas: Rota[], mapa: MapaBairros): Rota {
  return (rotaIdAgendamento && rotas.find((r) => r.id === rotaIdAgendamento)) || rotaDoCliente(cliente, rotas, mapa);
}

/** Rotas que rodam nesse dia da semana (1 = segunda). Rota sem dias = todos os dias. */
export function rotasDoDia(rotas: Rota[], diaSemana: number): Rota[] {
  return rotas.filter((r) => !r.dias_semana?.length || r.dias_semana.includes(diaSemana));
}

export function rotuloDias(dias: number[] | null | undefined): string {
  if (!dias?.length) return "todos os dias";
  return DIAS_SEMANA.filter((d) => dias.includes(d.valor)).map((d) => d.curto).join(", ");
}

/** Agrupa itens pela rota, na ordem das rotas (sem rota por último). */
export function agruparPorRota<T>(itens: T[], rotaDe: (item: T) => Rota): { rota: Rota; itens: T[] }[] {
  const grupos = new Map<string, { rota: Rota; itens: T[] }>();
  for (const item of itens) {
    const rota = rotaDe(item);
    if (!grupos.has(rota.id)) grupos.set(rota.id, { rota, itens: [] });
    grupos.get(rota.id)!.itens.push(item);
  }
  return [...grupos.values()].sort((a, b) => a.rota.ordem - b.rota.ordem || a.rota.nome.localeCompare(b.rota.nome));
}

export function lerMapa(linhas: { bairro_chave: string; rota_id: string }[] | null | undefined): MapaBairros {
  return Object.fromEntries((linhas ?? []).map((l) => [l.bairro_chave, l.rota_id]));
}
