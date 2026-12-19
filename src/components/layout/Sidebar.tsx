"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { moduloDaRota } from "@/lib/permissoes";
import { NAV_AREAS, NAV_ATALHOS, NAV_RODAPE, type MenuAcesso, type NavItem } from "./nav-items";
import { useMenuPreferencias } from "./MenuPreferencias";

const CHAVE_GRUPOS = "bubblepet:menu-areas";

type EstadoGrupos = Record<string, boolean>;

const VAZIO: EstadoGrupos = {};
const ouvintes = new Set<() => void>();
let cacheBruto: string | null = null;
let cache: EstadoGrupos = VAZIO;

function lerGrupos(): EstadoGrupos {
  try {
    const bruto = localStorage.getItem(CHAVE_GRUPOS);
    if (bruto !== cacheBruto) {
      cacheBruto = bruto;
      cache = bruto ? JSON.parse(bruto) : VAZIO;
    }
  } catch {}
  return cache;
}

function assinarGrupos(avisar: () => void) {
  ouvintes.add(avisar);
  window.addEventListener("storage", avisar);
  return () => {
    ouvintes.delete(avisar);
    window.removeEventListener("storage", avisar);
  };
}

/** Lembra quais áreas o usuário deixou abertas/fechadas. */
function useGruposAbertos() {
  const estado = useSyncExternalStore(assinarGrupos, lerGrupos, () => VAZIO);
  const alternar = (titulo: string, atual: boolean) => {
    const novo = { ...lerGrupos(), [titulo]: !atual };
    try {
      localStorage.setItem(CHAVE_GRUPOS, JSON.stringify(novo));
    } catch {}
    ouvintes.forEach((avisar) => avisar());
  };
  return { estado, alternar };
}

type Item = NavItem;

/** Item com ícone: atalho do dia a dia ou área com uma tela só. */
function ItemDireto({
  item: { href, label, icon: Icon },
  ativo,
  rail,
  onNavigate,
}: {
  item: Item;
  ativo: boolean;
  rail: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-label={label}
      aria-current={ativo ? "page" : undefined}
      className={cn(
        "flex h-10 shrink-0 items-center gap-3 overflow-hidden rounded-full px-[16px] text-sm font-semibold whitespace-nowrap transition-all duration-200",
        ativo ? "bg-brand" : "text-muted-foreground hover:bg-white/80 hover:text-foreground"
      )}
    >
      <Icon size={20} className="shrink-0" strokeWidth={ativo ? 2.2 : 1.9} />
      <span className={cn("transition-opacity duration-200", rail && "opacity-0 group-hover/rail:opacity-100")}>
        {label}
      </span>
    </Link>
  );
}

export function NavLinks({
  rail = false,
  menu,
  onNavigate,
}: {
  /** Trilho de ícones do desktop: os rótulos só aparecem quando o menu abre no hover. */
  rail?: boolean;
  menu: MenuAcesso;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const { estado, alternar } = useGruposAbertos();
  const { preferencias } = useMenuPreferencias();
  // A área da página atual abre sozinha; se a pessoa fechar, fica fechada só nesta página.
  const [fechadaAqui, setFechadaAqui] = useState<string | null>(null);

  const pode = (item: Item) => {
    if (item.somenteDono) return menu.dono;
    if (item.somenteAdmin) return menu.admin;
    if (item.somenteFiscal && !menu.fiscal) return false;
    const modulo = moduloDaRota(item.href);
    return !modulo || menu.modulos.includes(modulo);
  };
  const atalhos = NAV_ATALHOS.filter(pode);
  // Área sem nenhuma tela liberada some.
  const areas = NAV_AREAS.map((area) => ({ ...area, itens: area.itens.filter(pode) })).filter(
    (area) => area.itens.length > 0
  );
  const rodape = NAV_RODAPE.filter(pode);
  const todos = [...atalhos, ...areas.flatMap((a) => a.itens), ...rodape];

  // O item mais específico ganha (Visão geral x Cobranças online).
  const ativo = (href: string) =>
    pathname.startsWith(href) &&
    !todos.some((o) => o.href !== href && o.href.startsWith(href) && pathname.startsWith(o.href));

  const rotulo = cn("transition-opacity duration-200", rail && "opacity-0 group-hover/rail:opacity-100");

  return (
    <>
      <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden px-2.5 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {atalhos.map((item) => (
          <ItemDireto key={item.href} item={item} ativo={ativo(item.href)} rail={rail} onNavigate={onNavigate} />
        ))}

        {atalhos.length > 0 && areas.length > 0 && <span className="mx-4 my-2.5 h-px shrink-0 bg-border" />}

        {areas.map((area) => {
          // Área com uma tela só vira item direto, sem abrir e fechar.
          if (area.itens.length === 1) {
            const item = area.itens[0];
            return (
              <ItemDireto
                key={area.titulo}
                item={{ ...item, icon: area.icon }}
                ativo={ativo(item.href)}
                rail={rail}
                onNavigate={onNavigate}
              />
            );
          }
          const temAtivo = area.itens.some((item) => ativo(item.href));
          const chaveAqui = `${pathname}|${area.titulo}`;
          const fixa = preferencias.gruposAbertos;
          const aberto = fixa || (temAtivo ? fechadaAqui !== chaveAqui : (estado[area.titulo] ?? false));
          const Icone = area.icon;
          const cabecalho = (
            <>
              <span className="relative flex shrink-0">
                <Icone size={20} strokeWidth={1.9} />
                {/* No trilho fechado, o ícone da área atual ganha o ponto amarelo. */}
                {rail && temAtivo && (
                  <span className="absolute -top-1 -right-1 size-2 rounded-full bg-sun transition-opacity duration-200 group-hover/rail:opacity-0" />
                )}
              </span>
              <span className={rotulo}>{area.titulo}</span>
              {!fixa && (
                <ChevronRight
                  size={16}
                  strokeWidth={2.2}
                  className={cn(
                    "ml-auto shrink-0 text-muted-foreground transition-[transform,opacity] duration-200",
                    aberto && "rotate-90",
                    rail && "opacity-0 group-hover/rail:opacity-100"
                  )}
                />
              )}
            </>
          );
          const cabecalhoCls = cn(
            "flex h-10 shrink-0 items-center gap-3 overflow-hidden rounded-full px-[16px] text-sm font-bold whitespace-nowrap text-foreground transition-all duration-200",
            rail &&
              temAtivo &&
              "bg-primary/10 text-primary group-hover/rail:bg-transparent group-hover/rail:text-foreground"
          );
          return (
            <div key={area.titulo} className="flex flex-col gap-0.5">
              {fixa ? (
                <div className={cabecalhoCls}>{cabecalho}</div>
              ) : (
                <button
                  type="button"
                  aria-expanded={aberto}
                  aria-label={area.titulo}
                  onClick={() => {
                    if (temAtivo) setFechadaAqui(aberto ? chaveAqui : null);
                    else alternar(area.titulo, aberto);
                  }}
                  className={cn(cabecalhoCls, "hover:bg-white/80")}
                >
                  {cabecalho}
                </button>
              )}
              {/* No trilho fechado as telas somem: cada área é só um ícone. */}
              <div
                className={cn(
                  "grid transition-[grid-template-rows,opacity] duration-200",
                  !aberto
                    ? "grid-rows-[0fr] opacity-0"
                    : rail
                      ? "grid-rows-[0fr] opacity-0 group-hover/rail:grid-rows-[1fr] group-hover/rail:opacity-100"
                      : "grid-rows-[1fr] opacity-100"
                )}
              >
                <div className="min-h-0 overflow-hidden" inert={!aberto}>
                  <div className="my-0.5 ml-[26px] flex flex-col gap-0.5 border-l border-border pl-2.5">
                    {area.itens.map(({ href, label }) => {
                      const active = ativo(href);
                      return (
                        <Link
                          key={href}
                          href={href}
                          onClick={onNavigate}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "relative flex h-9 shrink-0 items-center rounded-full px-3 text-sm whitespace-nowrap transition-colors duration-200",
                            active
                              ? "bg-primary/10 font-semibold text-primary before:absolute before:inset-y-1.5 before:-left-[11px] before:w-0.5 before:rounded-full before:bg-primary"
                              : "font-medium text-muted-foreground hover:bg-white/80 hover:text-foreground"
                          )}
                        >
                          {label}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </nav>

      {/* Rodapé fixo: configurações, equipe e ajuda, longe do uso diário. */}
      {rodape.length > 0 && (
        <div className="mx-2.5 flex shrink-0 flex-col gap-0.5 border-t border-border/60 py-2.5">
          {rodape.map(({ href, label, icon: Icon }) => {
            const active = ativo(href);
            return (
              <Link
                key={href}
                href={href}
                onClick={onNavigate}
                aria-label={label}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-3 overflow-hidden rounded-full px-[17px] text-[13px] font-medium whitespace-nowrap transition-all duration-200",
                  active
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-white/80 hover:text-foreground"
                )}
              >
                <Icon size={18} className="shrink-0" strokeWidth={1.9} />
                <span className={rotulo}>{label}</span>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Ícone da marca: quadrado roxo com as bolhas. */
export function BrandIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden className={cn("size-10 shrink-0", className)}>
      <rect width="100" height="100" rx="24" fill="#5c2ed6" />
      <circle cx="50" cy="27" r="6.8" fill="#ffffff" />
      <circle cx="65" cy="41" r="12.8" fill="#f7b52a" />
      <circle cx="40" cy="62" r="18" fill="#ffffff" />
    </svg>
  );
}

/** Nome "bubblepets" recortado da arte da marca (public/marca). */
export function BrandWordmark({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/marca/bubblepets.png" alt="bubblepets" width={1131} height={200} className={cn("h-[27px] w-auto", className)} />
  );
}

/** Monograma "bp" do menu fechado. */
export function BrandMonogram({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/marca/bp.png" alt="bp" width={225} height={200} className={cn("h-9 w-auto", className)} />
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <BrandIcon />
      {!compact && <BrandWordmark />}
    </span>
  );
}

/**
 * Trilho de vidro flutuante: só ícones, abre por cima do conteúdo no hover.
 * Com o menu fixado, fica sempre aberto com os nomes e empurra o conteúdo.
 */
export function Sidebar({ menu }: { menu: MenuAcesso }) {
  const { fixo } = useMenuPreferencias().preferencias;
  const rail = !fixo;
  return (
    <aside
      className={cn(
        "sticky top-0 z-30 hidden h-screen shrink-0 py-6 pl-6 transition-[width] duration-300 ease-[cubic-bezier(.22,.61,.36,1)] lg:block",
        fixo ? "w-[284px]" : "w-[116px]"
      )}
    >
      <div
        className={cn(
          "absolute inset-y-6 left-6 flex flex-col overflow-hidden rounded-[40px] glass transition-[width] duration-300 ease-[cubic-bezier(.22,.61,.36,1)]",
          fixo ? "w-[244px]" : "group/rail w-[76px] hover:w-[244px]"
        )}
      >
        <div className="flex h-20 shrink-0 items-center px-[18px]">
          <Link href="/dashboard" aria-label="Início" className="relative flex items-center whitespace-nowrap">
            {/* Fechado: só o "bp". Aberto (fixo ou no hover): ícone + "bubblepets". */}
            {rail && (
              <BrandMonogram className="absolute left-0.5 transition-opacity duration-200 group-hover/rail:opacity-0" />
            )}
            <span
              className={cn(
                "flex items-center gap-2.5 transition-opacity duration-200",
                rail && "opacity-0 group-hover/rail:opacity-100"
              )}
            >
              <BrandIcon />
              <BrandWordmark />
            </span>
          </Link>
        </div>
        <NavLinks rail={rail} menu={menu} />
      </div>
    </aside>
  );
}
