/** Carrega o Google Maps no navegador uma vez só. Tipos mínimos do que usamos. */
import type { Ponto } from "@/lib/rota-mapa";

export type Camada = { setMap(mapa: MapaGoogle | null): void };
export type Marcador = Camada & { setPosition(p: Ponto): void };
export type MapaGoogle = { fitBounds(limites: Limites, margem?: number): void };
type Limites = { extend(p: Ponto): void };
type Simbolo = {
  path: unknown;
  scale: number;
  fillColor: string;
  fillOpacity: number;
  strokeColor: string;
  strokeWeight: number;
};

export type GoogleMaps = {
  Map: new (el: HTMLElement, opcoes: Record<string, unknown>) => MapaGoogle;
  Marker: new (opcoes: {
    map: MapaGoogle;
    position: Ponto;
    title?: string;
    zIndex?: number;
    icon?: Simbolo;
    label?: { text: string; color: string; fontSize: string; fontWeight: string };
  }) => Marcador;
  Polyline: new (opcoes: { map: MapaGoogle; path: Ponto[]; strokeColor: string; strokeOpacity: number; strokeWeight: number }) => Camada;
  LatLngBounds: new () => Limites;
  SymbolPath: { CIRCLE: unknown };
};

declare global {
  interface Window {
    google?: { maps?: GoogleMaps };
    __mapaPronto?: () => void;
    gm_authFailure?: () => void;
  }
}

const CHAVE = process.env.NEXT_PUBLIC_GOOGLE_MAPS_KEY;
let carregando: Promise<GoogleMaps> | null = null;

export function carregarGoogleMaps(): Promise<GoogleMaps> {
  if (!CHAVE) return Promise.reject(new Error("sem chave"));
  carregando ??= new Promise<GoogleMaps>((resolve, reject) => {
    window.__mapaPronto = () => (window.google?.maps ? resolve(window.google.maps) : reject(new Error("mapa")));
    // O Google chama isto quando recusa a chave.
    window.gm_authFailure = () => window.dispatchEvent(new Event("mapa-recusado"));
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(CHAVE)}&language=pt-BR&region=BR&loading=async&callback=__mapaPronto`;
    script.async = true;
    script.onerror = () => {
      carregando = null;
      script.remove();
      reject(new Error("rede"));
    };
    document.head.appendChild(script);
  });
  return carregando;
}
