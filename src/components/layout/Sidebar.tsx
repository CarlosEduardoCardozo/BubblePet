"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, PawPrint } from "lucide-react";
import { cn } from "@/lib/utils";
import { moduloDaRota } from "@/lib/permissoes";
import { NAV_GRUPOS, type MenuAcesso } from "./nav-items";

const CHAVE_GRUPOS = "bubblepet:menu-grupos";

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

/** Lembra quais grupos recolhíveis o usuário deixou abertos/fechados. */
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
  const grupos = NAV_GRUPOS.map((grupo) => ({
    ...grupo,
    itens: grupo.itens.filter((item) => {
      if (item.somenteDono) return menu.dono;
      if (item.somenteAdmin) return menu.admin;
      if (item.somenteFiscal && !menu.fiscal) return false;
      const modulo = moduloDaRota(item.href);
      return !modulo || menu.modulos.includes(modulo);
    }),
  })).filter((grupo) => grupo.itens.length > 0);
  const { estado, alternar } = useGruposAbertos();

  // O item mais específico ganha (Financeiro x Financeiro › Cobranças online).
  const ativo = (href: string) =>
    pathname.startsWith(href) &&
    !grupos.some((g) =>
      g.itens.some((o) => o.href !== href && o.href.startsWith(href) && pathname.startsWith(o.href))
    );

  return (
    <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden px-2.5 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {grupos.map((grupo, i) => {
        const temAtivo = grupo.itens.some((item) => ativo(item.href));
        // Fechado por padrão; abre sozinho se a página atual estiver dentro dele.
        const aberto = !grupo.recolhivel || (estado[grupo.titulo ?? ""] ?? temAtivo);
        const tituloCls = cn(
          "text-[11px] font-bold uppercase tracking-wider text-muted-foreground/70 transition-opacity duration-200",
          rail && "opacity-0 group-hover/rail:opacity-100"
        );
        return (
          <div key={grupo.titulo ?? "principal"} className="flex flex-col gap-0.5">
            {i > 0 && (
              <div className="relative mt-2 flex h-6 items-center px-4">
                {grupo.titulo &&
                  (grupo.recolhivel ? (
                    <button
                      type="button"
                      onClick={() => alternar(grupo.titulo!, aberto)}
                      aria-expanded={aberto}
                      className={cn(
                        tituloCls,
                        "-mx-2 flex flex-1 items-center justify-between rounded-full px-2 py-0.5 hover:text-foreground"
                      )}
                    >
                      {grupo.titulo}
                      <ChevronDown
                        size={14}
                        strokeWidth={2.4}
                        className={cn("transition-transform duration-200", !aberto && "-rotate-90")}
                      />
                    </button>
                  ) : (
                    <span className={tituloCls}>{grupo.titulo}</span>
                  ))}
                {/* No trilho fechado o título some: fica só um traço separando os grupos. */}
                {rail && (
                  <span className="pointer-events-none absolute inset-x-3 top-1/2 h-px bg-border transition-opacity duration-200 group-hover/rail:opacity-0" />
                )}
              </div>
            )}
            <div
              className={cn(
                "grid transition-[grid-template-rows,opacity] duration-200",
                aberto ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
              )}
            >
              <div className="flex min-h-0 flex-col gap-0.5 overflow-hidden" inert={!aberto}>
                {grupo.itens.map(({ href, label, icon: Icon }) => {
                  const active = ativo(href);
                  return (
                    <Link
                      key={href}
                      href={href}
                      onClick={onNavigate}
                      aria-label={label}
                      className={cn(
                        "flex h-10 shrink-0 items-center gap-3 overflow-hidden rounded-full px-[16px] text-sm font-semibold whitespace-nowrap transition-all duration-200",
                        active
                          ? "bg-brand"
                          : "text-muted-foreground hover:bg-white/80 hover:text-foreground"
                      )}
                    >
                      <Icon size={20} className="shrink-0" strokeWidth={active ? 2.2 : 1.9} />
                      <span
                        className={cn(
                          "transition-opacity duration-200",
                          rail && "opacity-0 group-hover/rail:opacity-100"
                        )}
                      >
                        {label}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5 text-lg font-extrabold tracking-tight text-foreground">
      <span className="relative flex size-10 shrink-0 items-center justify-center rounded-2xl bg-brand">
        <PawPrint size={19} />
        <span className="absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-white bg-sun" />
      </span>
      {!compact && (
        <span>
          Bubble<span className="text-primary">Pet</span>
        </span>
      )}
    </span>
  );
}

/** Trilho de vidro flutuante: só ícones, abre por cima do conteúdo no hover. */
export function Sidebar({ menu }: { menu: MenuAcesso }) {
  return (
    <aside className="sticky top-0 z-30 hidden h-screen w-[116px] shrink-0 py-6 pl-6 lg:block">
      <div className="group/rail absolute inset-y-6 left-6 flex w-[76px] flex-col overflow-hidden rounded-[40px] glass transition-[width] duration-300 ease-[cubic-bezier(.22,.61,.36,1)] hover:w-[244px]">
        <div className="flex h-20 shrink-0 items-center px-[18px]">
          <Link href="/dashboard" aria-label="Início" className="flex items-center gap-2.5 whitespace-nowrap">
            <Brand compact />
            <span className="text-lg font-extrabold tracking-tight opacity-0 transition-opacity duration-200 group-hover/rail:opacity-100">
              Bubble<span className="text-primary">Pet</span>
            </span>
          </Link>
        </div>
        <NavLinks rail menu={menu} />
      </div>
    </aside>
  );
}
