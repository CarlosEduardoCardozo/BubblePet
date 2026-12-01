"use client";

import { useEffect } from "react";

/**
 * Se o Supabase mandar o link de redefinição para a página inicial (quando
 * /redefinir-senha não está na lista de endereços permitidos), leva para a
 * tela de senha nova sem perder os dados do link.
 */
export function RecuperacaoRedirect() {
  useEffect(() => {
    const { hash, search, pathname } = window.location;
    if (pathname === "/redefinir-senha") return;
    if (/type=recovery/.test(hash) || (/error_code=otp_expired/.test(hash) && /access_denied/.test(hash))) {
      window.location.replace(`/redefinir-senha${search}${hash}`);
    }
  }, []);
  return null;
}
