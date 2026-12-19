"use client";

import { useEffect, useState } from "react";
import { LocateFixed, LocateOff } from "lucide-react";
import { distanciaReta, type Ponto } from "@/lib/rota-mapa";

type Estado = "ligando" | "ligada" | "negada" | "sem_sinal" | "encerrada";
const INTERVALO_MS = 15_000;
/** Parado no mesmo lugar: avisa só de vez em quando que ainda está ali. */
const PARADO_MS = 60_000;

const TEXTO: Record<Estado, string> = {
  ligando: "Ligando a localização... Aceite o pedido do celular.",
  ligada: "Localização ligada. Deixe esta tela aberta para o tutor acompanhar.",
  negada: "Localização bloqueada neste celular. Libere nas permissões do navegador para o tutor acompanhar.",
  sem_sinal: "Sem sinal de localização agora. Tentando de novo...",
  encerrada: "",
};

/** Enquanto a rota está aberta, manda a posição do celular e mantém a tela acesa. */
export function CompartilharLocalizacao({ viagemId }: { viagemId: string }) {
  const [estado, setEstado] = useState<Estado>("ligando");

  useEffect(() => {
    if (!("geolocation" in navigator)) return;
    let ultimoEnvio = 0;
    let ultimoPonto: Ponto | null = null;
    let enviando = false;
    let vivo = true;

    const vigia = navigator.geolocation.watchPosition(
      async ({ coords }) => {
        if (!vivo) return;
        const ponto = { lat: coords.latitude, lng: coords.longitude };
        const passou = Date.now() - ultimoEnvio;
        const parado = !!ultimoPonto && distanciaReta(ultimoPonto, ponto) < 20;
        if (enviando || passou < (parado ? PARADO_MS : INTERVALO_MS)) return;
        enviando = true;
        try {
          const r = await fetch("/api/motorista/posicao", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ viagemId, ...ponto }),
          });
          if (!vivo) return;
          if (!r.ok) throw new Error();
          const { ativa } = (await r.json()) as { ativa: boolean };
          ultimoEnvio = Date.now();
          ultimoPonto = ponto;
          setEstado(ativa ? "ligada" : "encerrada");
          if (!ativa) navigator.geolocation.clearWatch(vigia);
        } catch {
          if (vivo) setEstado("sem_sinal");
        } finally {
          enviando = false;
        }
      },
      (erro) => setEstado(erro.code === erro.PERMISSION_DENIED ? "negada" : "sem_sinal"),
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 30_000 }
    );

    let trava: WakeLockSentinel | null = null;
    const acender = async () => {
      if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
      try {
        const nova = await navigator.wakeLock.request("screen");
        if (vivo) trava = nova;
        else await nova.release();
      } catch {
        // Bateria fraca ou navegador sem suporte: a rota segue sem isso.
      }
    };
    acender();
    document.addEventListener("visibilitychange", acender);

    return () => {
      vivo = false;
      navigator.geolocation.clearWatch(vigia);
      document.removeEventListener("visibilitychange", acender);
      trava?.release().catch(() => {});
    };
  }, [viagemId]);

  if (estado === "encerrada") return null;
  const ruim = estado === "negada" || estado === "sem_sinal";
  return (
    <p
      className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium ${ruim ? "bg-sun/50 text-[#5c3d00]" : "bg-primary/10 text-primary"}`}
      role="status"
    >
      {ruim ? <LocateOff size={16} className="shrink-0" /> : <LocateFixed size={16} className="shrink-0" />}
      {TEXTO[estado]}
    </p>
  );
}
