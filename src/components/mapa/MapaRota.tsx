"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { decodificarTrajeto, type Ponto } from "@/lib/rota-mapa";
import { carregarGoogleMaps, type Camada, type GoogleMaps, type MapaGoogle, type Marcador } from "./google-maps";

export type PinoMapa = Ponto & { texto: string; titulo: string; cor: string };

const SEM_TRAJETO: string[] = [];

/** Mapa com as paradas numeradas, a linha do trajeto e o carro do motorista. */
export function MapaRota({
  pinos,
  trajeto = SEM_TRAJETO,
  carro,
  seguirCarro = false,
  className,
}: {
  pinos: PinoMapa[];
  trajeto?: string[];
  carro?: Ponto | null;
  /** Mantém o carro e as paradas sempre na tela. */
  seguirCarro?: boolean;
  className?: string;
}) {
  const caixa = useRef<HTMLDivElement>(null);
  const marcadorCarro = useRef<Marcador | null>(null);
  const [google, setGoogle] = useState<{ maps: GoogleMaps; mapa: MapaGoogle } | null>(null);
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    let vivo = true;
    const recusado = () => setFalhou(true);
    window.addEventListener("mapa-recusado", recusado);
    carregarGoogleMaps()
      .then((maps) => {
        if (!vivo || !caixa.current) return;
        const mapa = new maps.Map(caixa.current, {
          center: { lat: -15.8, lng: -47.9 },
          zoom: 4,
          maxZoom: 17,
          disableDefaultUI: true,
          zoomControl: true,
          clickableIcons: false,
          // Um dedo rola a página; dois mexem no mapa.
          gestureHandling: "cooperative",
        });
        setGoogle({ maps, mapa });
      })
      .catch(() => vivo && setFalhou(true));
    return () => {
      vivo = false;
      window.removeEventListener("mapa-recusado", recusado);
    };
  }, []);

  // A tela se atualiza sozinha: só redesenha quando algo mudou de verdade.
  const desenho = JSON.stringify({ pinos, trajeto });
  useEffect(() => {
    if (!google) return;
    const { maps, mapa } = google;
    const dados = JSON.parse(desenho) as { pinos: PinoMapa[]; trajeto: string[] };
    const camadas: Camada[] = [];
    const limites = new maps.LatLngBounds();
    for (const codigo of dados.trajeto) {
      const path = decodificarTrajeto(codigo);
      path.forEach((p) => limites.extend(p));
      camadas.push(new maps.Polyline({ map: mapa, path, strokeColor: "#6b3ae4", strokeOpacity: 0.85, strokeWeight: 5 }));
    }
    for (const p of dados.pinos) {
      const position = { lat: p.lat, lng: p.lng };
      limites.extend(position);
      camadas.push(
        new maps.Marker({
          map: mapa,
          position,
          title: p.titulo,
          icon: { path: maps.SymbolPath.CIRCLE, scale: 13, fillColor: p.cor, fillOpacity: 1, strokeColor: "#ffffff", strokeWeight: 2 },
          label: { text: p.texto, color: "#ffffff", fontSize: "12px", fontWeight: "700" },
        })
      );
    }
    if (dados.pinos.length) mapa.fitBounds(limites, 36);
    return () => camadas.forEach((c) => c.setMap(null));
  }, [google, desenho]);

  const lat = carro?.lat;
  const lng = carro?.lng;
  useEffect(() => {
    if (!google) return;
    if (lat == null || lng == null) {
      marcadorCarro.current?.setMap(null);
      marcadorCarro.current = null;
      return;
    }
    if (marcadorCarro.current) marcadorCarro.current.setPosition({ lat, lng });
    else
      marcadorCarro.current = new google.maps.Marker({
        map: google.mapa,
        position: { lat, lng },
        title: "Motorista",
        zIndex: 1000,
        icon: { path: google.maps.SymbolPath.CIRCLE, scale: 16, fillColor: "#ffffff", fillOpacity: 1, strokeColor: "#6b3ae4", strokeWeight: 3 },
        label: { text: "🚐", color: "#000000", fontSize: "16px", fontWeight: "400" },
      });
  }, [google, lat, lng]);

  useEffect(() => {
    if (!google || !seguirCarro || lat == null || lng == null) return;
    const limites = new google.maps.LatLngBounds();
    limites.extend({ lat, lng });
    for (const p of (JSON.parse(desenho) as { pinos: PinoMapa[] }).pinos) limites.extend({ lat: p.lat, lng: p.lng });
    google.mapa.fitBounds(limites, 48);
  }, [google, desenho, seguirCarro, lat, lng]);

  return (
    <div className={cn("relative h-64 overflow-hidden rounded-card bg-muted", className)}>
      <div ref={caixa} className="size-full" role="region" aria-label="Mapa da rota" />
      {falhou && (
        <p className="absolute inset-0 flex items-center justify-center bg-muted px-6 text-center text-sm text-muted-foreground">
          O mapa não abriu agora. A rota continua funcionando normalmente.
        </p>
      )}
    </div>
  );
}
