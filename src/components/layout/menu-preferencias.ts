/** Cookie (e não localStorage) para o servidor já desenhar o menu do jeito escolhido, sem piscar. */
export const COOKIE_MENU = "bubblepet-menu";

export type MenuPreferencias = {
  /** Menu do computador sempre aberto com os nomes, em vez do trilho de ícones que abre no hover. */
  fixo: boolean;
  /** Grupos (Cadastros, Gestão, Sistema) sempre mostrando os itens, sem abrir e fechar. */
  gruposAbertos: boolean;
};

export const PREFERENCIAS_PADRAO: MenuPreferencias = { fixo: false, gruposAbertos: false };

/** Lê o valor do cookie; qualquer coisa estranha volta para o padrão. */
export function lerPreferenciasMenu(bruto: string | undefined): MenuPreferencias {
  if (!bruto) return PREFERENCIAS_PADRAO;
  try {
    const p = JSON.parse(decodeURIComponent(bruto));
    return { fixo: p?.fixo === true, gruposAbertos: p?.gruposAbertos === true };
  } catch {
    return PREFERENCIAS_PADRAO;
  }
}
