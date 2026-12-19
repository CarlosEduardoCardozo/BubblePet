"use client";

import { useEffect, useState } from "react";
import { DateTime } from "luxon";
import { CheckCircle2, Clock, Truck } from "lucide-react";
import { MapaRota } from "@/components/mapa/MapaRota";
import type { Acompanhamento } from "@/lib/rota-viagem-servidor";

const INTERVALO_MS = 15_000;

function Aviso({ icone, titulo, texto }: { icone: React.ReactNode; titulo: string; texto: string }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">{icone}</span>
      <h1 className="text-xl font-semibold">{titulo}</h1>
      <p className="text-sm text-muted-foreground">{texto}</p>
    </main>
  );
}

export function AcompanharView({ token, inicial }: { token: string; inicial: Acompanhamento }) {
  const [dados, setDados] = useState(inicial);
  const [semSinal, setSemSinal] = useState(false);
  const ativo = dados.estado === "ativo";

  useEffect(() => {
    if (!ativo) return;
    let vivo = true;
    const atualizar = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch(`/api/acompanhar/${token}`, { cache: "no-store" });
        if (!r.ok) throw new Error();
        const novo = (await r.json()) as Acompanhamento;
        if (!vivo) return;
        setDados(novo);
        setSemSinal(false);
      } catch {
        if (vivo) setSemSinal(true);
      }
    };
    const id = setInterval(atualizar, INTERVALO_MS);
    document.addEventListener("visibilitychange", atualizar);
    return () => {
      vivo = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", atualizar);
    };
  }, [ativo, token]);

  if (dados.estado === "encerrado") {
    return (
      <Aviso icone={<Clock size={26} />} titulo="Acompanhamento encerrado" texto="Este link não está mais ativo. Qualquer dúvida, fale com o petshop." />
    );
  }
  if (dados.estado === "concluido") {
    return (
      <Aviso
        icone={<CheckCircle2 size={26} />}
        titulo={dados.lado === "busca" ? `Já pegamos ${dados.petNome}!` : `${dados.petNome} já está em casa!`}
        texto={`Obrigado por confiar no ${dados.petshopNome}. 🐾`}
      />
    );
  }

  const { paradasAntes } = dados;
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pb-8 pt-6">
      <header className="flex items-center gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-primary text-primary-foreground">
          <Truck size={22} />
        </span>
        <div className="flex flex-col">
          <span className="text-xs font-medium text-primary">{dados.petshopNome}</span>
          <h1 className="text-xl font-semibold leading-tight">
            {dados.lado === "busca" ? `Indo buscar ${dados.petNome}` : `${dados.petNome} está voltando para casa`}
          </h1>
        </div>
      </header>

      <section className="flex flex-col gap-1 rounded-2xl bg-white p-4 shadow-sm" aria-live="polite">
        {dados.previsao && (
          <>
            <span className="text-sm text-muted-foreground">Chegada prevista</span>
            <span className="text-3xl font-extrabold tracking-tight">
              {DateTime.fromISO(dados.previsao).setZone("America/Sao_Paulo").toFormat("HH:mm")}
            </span>
          </>
        )}
        <span className="text-sm">
          {paradasAntes === 0
            ? `${dados.motorista ?? "O motorista"} está vindo direto para você.`
            : `${dados.motorista ?? "O motorista"} ainda faz ${paradasAntes} parada${paradasAntes === 1 ? "" : "s"} antes da sua.`}
        </span>
      </section>

      <MapaRota
        className="h-[50dvh]"
        pinos={[{ ...dados.destino, texto: "•", titulo: "Seu endereço", cor: "#6b3ae4" }]}
        carro={dados.posicao}
        seguirCarro
      />
      <p className="text-center text-xs text-muted-foreground">
        {semSinal
          ? "Sem internet agora. Tentando de novo..."
          : dados.posicao
            ? "A posição se atualiza sozinha. O horário é uma estimativa."
            : "A posição do motorista aparece assim que o celular dele enviar o sinal."}
      </p>
    </main>
  );
}
