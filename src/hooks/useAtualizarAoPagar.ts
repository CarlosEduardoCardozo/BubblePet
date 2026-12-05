"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

const INTERVALO_MS = 15000;

/**
 * Recarrega a tela quando alguma cobrança do Asaas muda (pagou, venceu,
 * estornou). Confere só a data da última mudança, com a aba visível; quem
 * não tem nenhuma cobrança não fica consultando.
 */
export function useAtualizarAoPagar() {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    let ultima: string | null | undefined;
    let parado = false;
    let consultando = false;

    async function conferir() {
      if (parado || consultando || document.visibilityState !== "visible") return;
      consultando = true;
      try {
        const { data, error } = await supabase
          .from("cobrancas")
          .select("atualizado_em")
          .order("atualizado_em", { ascending: false })
          .limit(1);
        if (error) return;
        const atual = data?.[0]?.atualizado_em ?? null;
        if (ultima === undefined) {
          ultima = atual;
          // Sem cobrança nenhuma: o petshop não usa o Asaas, não precisa vigiar.
          if (atual === null) parar();
          return;
        }
        if (atual !== ultima) {
          ultima = atual;
          router.refresh();
        }
      } finally {
        consultando = false;
      }
    }

    const timer = setInterval(conferir, INTERVALO_MS);
    const aoVoltar = () => void conferir();
    document.addEventListener("visibilitychange", aoVoltar);
    function parar() {
      parado = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", aoVoltar);
    }
    void conferir();
    return parar;
  }, [router]);
}
