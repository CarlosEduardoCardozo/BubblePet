"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Share, SquarePlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";

// Evento do Chrome/Android que permite abrir o "Instalar app" pelo nosso botão.
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const CHAVE_DISPENSADO = "bp-instalar-dispensado-ate";
const DIAS_SEM_MOSTRAR = 30;

// Páginas do tutor (link de agendamento, QR code) e a landing não oferecem
// instalar: o app instalado abre no painel do petshop.
const SEM_AVISO = ["/agendar", "/enviar", "/meu-link"];

function rodandoInstalado() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function ehIOS() {
  const ua = navigator.userAgent;
  return /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

function dispensadoAgora() {
  const ate = Number(localStorage.getItem(CHAVE_DISPENSADO) ?? 0);
  return ate > Date.now();
}

export function InstalarApp() {
  const pathname = usePathname();
  const [modo, setModo] = useState<"android" | "ios" | null>(null);
  const [evento, setEvento] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (rodandoInstalado()) return;
    const celular = window.matchMedia("(pointer: coarse)").matches;

    function aoPoderInstalar(e: Event) {
      e.preventDefault();
      setEvento(e as BeforeInstallPromptEvent);
      if (celular && !dispensadoAgora()) setModo("android");
    }
    function aoInstalar() {
      setModo(null);
      setEvento(null);
    }
    window.addEventListener("beforeinstallprompt", aoPoderInstalar);
    window.addEventListener("appinstalled", aoInstalar);

    // iPhone não tem o evento: mostramos o passo a passo do Safari, com um
    // respiro pra não aparecer junto com a página.
    const timer = ehIOS() && !dispensadoAgora() ? window.setTimeout(() => setModo("ios"), 1500) : undefined;

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("beforeinstallprompt", aoPoderInstalar);
      window.removeEventListener("appinstalled", aoInstalar);
    };
  }, []);

  if (!modo) return null;
  if (pathname === "/" || SEM_AVISO.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return null;
  }

  function dispensar() {
    localStorage.setItem(CHAVE_DISPENSADO, String(Date.now() + DIAS_SEM_MOSTRAR * 86_400_000));
    setModo(null);
  }

  async function instalar() {
    if (!evento) return;
    await evento.prompt();
    const { outcome } = await evento.userChoice;
    setEvento(null);
    if (outcome === "accepted") setModo(null);
    else dispensar();
  }

  return (
    <div
      role="dialog"
      aria-label="Instalar o BubblePet"
      className="fixed inset-x-3 z-50 mx-auto max-w-md rounded-2xl border border-border bg-card p-4 shadow-xl"
      style={{ bottom: "calc(env(safe-area-inset-bottom) + 12px)" }}
    >
      <button
        type="button"
        onClick={dispensar}
        aria-label="Agora não"
        className="absolute top-2 right-2 rounded-full p-2 text-muted-foreground hover:bg-muted"
      >
        <X size={16} />
      </button>
      <div className="flex items-start gap-3 pr-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/icon-192.png" alt="" className="size-12 shrink-0 rounded-xl" />
        <div className="min-w-0">
          <p className="font-bold">Instale o BubblePet no celular</p>
          {modo === "android" ? (
            <p className="mt-0.5 text-sm text-muted-foreground">
              Abra direto da tela inicial, em tela cheia, como um aplicativo.
            </p>
          ) : (
            <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
              Toque em <Share size={15} className="inline -mt-1 text-primary" aria-label="Compartilhar" />{" "}
              <strong className="text-foreground">Compartilhar</strong> e depois em{" "}
              <SquarePlus size={15} className="inline -mt-1 text-primary" aria-hidden />{" "}
              <strong className="text-foreground">Adicionar à Tela de Início</strong>.
            </p>
          )}
        </div>
      </div>
      {modo === "android" && (
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="ghost" onClick={dispensar}>
            Agora não
          </Button>
          <Button onClick={instalar}>Instalar</Button>
        </div>
      )}
    </div>
  );
}
