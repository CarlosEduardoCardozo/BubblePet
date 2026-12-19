"use client";

import { createContext, useContext, useState } from "react";
import { COOKIE_MENU, PREFERENCIAS_PADRAO, type MenuPreferencias } from "./menu-preferencias";

type Contexto = {
  preferencias: MenuPreferencias;
  mudar: (parcial: Partial<MenuPreferencias>) => void;
};

const MenuPreferenciasContext = createContext<Contexto>({
  preferencias: PREFERENCIAS_PADRAO,
  mudar: () => {},
});

export function MenuPreferenciasProvider({
  inicial,
  children,
}: {
  inicial: MenuPreferencias;
  children: React.ReactNode;
}) {
  const [preferencias, setPreferencias] = useState(inicial);
  const mudar = (parcial: Partial<MenuPreferencias>) => {
    const novo = { ...preferencias, ...parcial };
    setPreferencias(novo);
    // Vale por um ano neste navegador.
    document.cookie = `${COOKIE_MENU}=${encodeURIComponent(JSON.stringify(novo))}; path=/; max-age=31536000; samesite=lax`;
  };
  return (
    <MenuPreferenciasContext.Provider value={{ preferencias, mudar }}>
      {children}
    </MenuPreferenciasContext.Provider>
  );
}

export function useMenuPreferencias() {
  return useContext(MenuPreferenciasContext);
}
