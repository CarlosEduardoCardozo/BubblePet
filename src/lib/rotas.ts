/**
 * Rotas do leva e traz. Puro: servidor e navegador.
 * A rota de um cliente é a escolhida no cadastro dele ou, se não houver,
 * a rota ligada ao bairro dele (bairro normalizado).
 */

export type Rota = { id: string; nome: string; cor: string; ordem: number };
export type MapaBairros = Record<string, string>; // bairro_chave → rota_id

export const SEM_ROTA: Rota = { id: "sem-rota", nome: "Sem rota", cor: "#94a3b8", ordem: 9999 };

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

export function rotaDoCliente(
  cliente: { bairro: string | null; rota_id: string | null },
  rotas: Rota[],
  mapa: MapaBairros
): Rota {
  const porId = (id: string | null | undefined) => (id ? rotas.find((r) => r.id === id) : undefined);
  return porId(cliente.rota_id) ?? porId(mapa[chaveBairro(cliente.bairro)]) ?? SEM_ROTA;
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
