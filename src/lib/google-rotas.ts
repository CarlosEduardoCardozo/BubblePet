import "server-only";

import { chaveEndereco, distanciaReta, ordenarPorProximidade, type Ponto } from "@/lib/rota-mapa";

/**
 * Google Maps no servidor: endereço → ponto (Geocoding) e menor caminho
 * (Routes). GOOGLE_MAPS_SERVER_KEY nunca vai pro navegador.
 */
export class MapaIndisponivel extends Error {}

/** Limite de paradas do Google por cálculo. */
const MAX_PARADAS = 25;
/** Endereço mais longe que isso da partida é quase sempre cadastro errado. */
const LONGE_M = 100_000;

export function mapaDisponivel(): boolean {
  return !!process.env.GOOGLE_MAPS_SERVER_KEY;
}

function chaveServidor(): string {
  const chave = process.env.GOOGLE_MAPS_SERVER_KEY;
  if (!chave) throw new MapaIndisponivel("O Google Maps ainda não está configurado no BubblePet.");
  return chave;
}

export type PontoAchado = Ponto & { aproximado: boolean };

type RespostaGeo = {
  status: string;
  results?: {
    types: string[];
    address_components: { long_name: string; types: string[] }[];
    partial_match?: boolean;
    geometry: { location: Ponto; location_type: string };
  }[];
};

/** Só bairro, cidade, estado ou país: não serve como parada. */
const AMPLOS = ["country", "administrative_area_level_1", "administrative_area_level_2", "locality", "postal_town", "sublocality", "neighborhood"];
const TIPO_DE_RUA = /^(rua|r|avenida|av|travessa|tv|rodovia|rod|br|sc|estrada|estr|alameda|al|servidao|serv|praca|pc|beco|largo|via)\b/;
const PALAVRAS_VAZIAS = new Set(["rua", "avenida", "travessa", "rodovia", "estrada", "alameda", "servidao", "praca", "das", "dos", "bal", "balneario", "numero"]);

export type CadastroEndereco = { rua: string; bairro: string | null; cidade: string | null };

const palavras = (texto: string) =>
  chaveEndereco(texto)
    .split(" ")
    .filter((p) => (p.length > 2 || /^\d+$/.test(p)) && !PALAVRAS_VAZIAS.has(p));

/** Mesma palavra com até 2 letras de diferença ("Siricio" e "Cirício"); número tem que ser igual. */
function parecida(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\d/.test(a + b) || Math.min(a.length, b.length) < 5) return false;
  let linha = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const nova = [i];
    for (let j = 1; j <= b.length; j++) {
      nova[j] = Math.min(linha[j] + 1, nova[j - 1] + 1, linha[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    linha = nova;
  }
  return linha[b.length] <= (Math.min(a.length, b.length) >= 6 ? 2 : 1);
}

/** "alagoas 106" + "santo antonio" + "piçarras" → "Rua alagoas, 106 - santo antonio, piçarras, Brasil". */
function escreverEndereco({ rua, bairro, cidade }: CadastroEndereco): string | null {
  const limpa = rua.replace(/\s+/g, " ").trim();
  if (!/[a-z]/i.test(limpa) && !/\d\D+\d/.test(limpa)) return null;
  const comTipo = TIPO_DE_RUA.test(chaveEndereco(limpa)) ? limpa : `Rua ${limpa}`;
  const comVirgula = comTipo.replace(/^(.*\S\s.*?[^\s,]),?\s+(?:n[ºo°.]*\s*)?(\d+)\s?[a-z]?$/i, "$1, $2");
  return [bairro ? `${comVirgula} - ${bairro}` : comVirgula, cidade?.trim(), "Brasil"].filter(Boolean).join(", ");
}

type Resultado = NonNullable<RespostaGeo["results"]>[number];

/** Melhor resposta do Google que seja uma parada possível, perto da partida. */
async function perguntar(busca: string, perto?: Ponto): Promise<Resultado | null> {
  const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  url.searchParams.set("address", busca);
  url.searchParams.set("components", "country:BR");
  url.searchParams.set("language", "pt-BR");
  if (perto) {
    url.searchParams.set("bounds", `${perto.lat - 0.3},${perto.lng - 0.3}|${perto.lat + 0.3},${perto.lng + 0.3}`);
  }
  url.searchParams.set("key", chaveServidor());

  const resposta = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  const dados = (await resposta.json()) as RespostaGeo;
  if (dados.status === "ZERO_RESULTS" || dados.status === "INVALID_REQUEST") return null;
  if (dados.status !== "OK" || !dados.results) {
    console.error("Google Geocoding:", dados.status);
    throw new MapaIndisponivel("O Google Maps não respondeu. Tente de novo em instantes.");
  }
  const r = dados.results[0];
  if (!r || r.types.some((t) => AMPLOS.includes(t))) return null;
  if (perto && distanciaReta(perto, r.geometry.location) > LONGE_M) return null;
  return r;
}

function paraPonto(r: Resultado, confere: boolean): PontoAchado {
  const preciso = confere && ["ROOFTOP", "RANGE_INTERPOLATED"].includes(r.geometry.location_type) && !r.partial_match;
  return { lat: r.geometry.location.lat, lng: r.geometry.location.lng, aproximado: !preciso };
}

/**
 * null = endereço não encontrado. `perto` puxa a busca para a região da
 * partida. Com `cadastro`, recusa quando o Google troca a rua ou a cidade:
 * melhor avisar que não achou do que mandar o motorista ao lugar errado.
 *
 * O bairro vai primeiro, porque a mesma rua e número podem existir em dois
 * bairros (XV de Novembro, 224, em Joinville). Mas em cidade pequena ele faz o
 * Google se perder: aí vale a busca sem ele.
 */
export async function localizar(endereco: string, perto?: Ponto, cadastro?: CadastroEndereco): Promise<PontoAchado | null> {
  if (!cadastro) {
    const r = await perguntar(endereco, perto);
    return r && paraPonto(r, true);
  }

  const bairro = /[a-z]{2}/i.test(cadastro.bairro ?? "") ? cadastro.bairro!.trim() : null;
  const doBairro = palavras(bairro ?? "");
  const cidade = palavras(cadastro.cidade ?? "");
  const ruaEscrita = palavras(cadastro.rua);
  let reserva: PontoAchado | null = null;

  for (const tentativa of bairro ? [bairro, null] : [null]) {
    const busca = escreverEndereco({ ...cadastro, bairro: tentativa });
    const r = busca ? await perguntar(busca, perto) : null;
    if (!r) continue;
    const parte = (tipos: string[]) =>
      palavras(r.address_components.filter((c) => c.types.some((t) => tipos.includes(t))).map((c) => c.long_name).join(" "));
    const ruaAchada = parte(["route"]);
    const cidadeAchada = parte(["locality", "administrative_area_level_2"]);
    const bairroAchado = parte(["sublocality", "neighborhood"]);
    const mesmaCidade = cidade.length > 0 && cidade.every((p) => cidadeAchada.includes(p));
    const mesmaRua = ruaAchada.length > 0 && ruaAchada.every((p) => ruaEscrita.some((q) => parecida(p, q)));
    // Sem rua na resposta é praia, praça ou comércio com nome parecido.
    if (!ruaAchada.length || (r.partial_match && !(mesmaRua && mesmaCidade))) continue;
    const outroBairro =
      doBairro.length > 0 && bairroAchado.length > 0 && !bairroAchado.some((p) => doBairro.some((q) => parecida(p, q)));
    // Rua em cidade vizinha ou em outro bairro: vale, mas pede conferência.
    // Se com e sem o bairro deu no mesmo lugar, o impreciso é o bairro do cadastro.
    const confirmado = !!reserva && distanciaReta(reserva, r.geometry.location) < 300;
    const ponto = paraPonto(r, mesmaCidade && (!outroBairro || confirmado));
    if (!ponto.aproximado) return ponto;
    reserva ??= ponto;
  }
  return reserva;
}

type RespostaRota = {
  routes?: {
    optimizedIntermediateWaypointIndex?: number[];
    legs?: { duration?: string; distanceMeters?: number }[];
    polyline?: { encodedPolyline?: string };
  }[];
  error?: { status?: string; message?: string };
};

async function pedirRota(origem: Ponto, paradas: Ponto[], destino: Ponto, otimizar: boolean) {
  const local = (p: Ponto) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
  const resposta = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": chaveServidor(),
      "X-Goog-FieldMask":
        "routes.optimizedIntermediateWaypointIndex,routes.legs.duration,routes.legs.distanceMeters,routes.polyline.encodedPolyline",
    },
    body: JSON.stringify({
      origin: local(origem),
      destination: local(destino),
      intermediates: paradas.map(local),
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_AWARE",
      optimizeWaypointOrder: otimizar,
      languageCode: "pt-BR",
      regionCode: "BR",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const dados = (await resposta.json()) as RespostaRota;
  const rota = dados.routes?.[0];
  if (!resposta.ok) {
    console.error("Google Routes:", resposta.status, dados.error?.status);
    throw new MapaIndisponivel("O Google Maps não conseguiu calcular a rota. Tente de novo em instantes.");
  }
  if (!rota?.legs || rota.legs.length !== paradas.length + 1) {
    throw new MapaIndisponivel("Não há caminho de carro entre esses endereços. Confira a partida, a volta e os endereços.");
  }
  const indices = rota.optimizedIntermediateWaypointIndex;
  const valida =
    otimizar && indices?.length === paradas.length && new Set(indices).size === paradas.length && indices.every((i) => i >= 0 && i < paradas.length);
  return {
    ordem: valida ? indices! : paradas.map((_, i) => i),
    trechos: rota.legs.map((l) => ({ distancia_m: Math.round(l.distanceMeters ?? 0), duracao_s: Math.round(parseFloat(l.duration ?? "0") || 0) })),
    linha: rota.polyline?.encodedPolyline ?? "",
  };
}

export type RotaCalculada<T> = {
  paradas: (T & { distancia_m: number; duracao_s: number })[];
  volta: { distancia_m: number; duracao_s: number };
  trajeto: string[];
};

/** Menor caminho partida → paradas → volta (ou só recalcula, na ordem dada). */
export async function calcularRota<T extends Ponto>(
  origem: Ponto,
  destino: Ponto,
  paradas: T[],
  otimizar: boolean
): Promise<RotaCalculada<T>> {
  if (paradas.length <= MAX_PARADAS) {
    const r = await pedirRota(origem, paradas, destino, otimizar && paradas.length > 1);
    return {
      paradas: r.ordem.map((de, i) => ({ ...paradas[de], ...r.trechos[i] })),
      volta: r.trechos[paradas.length],
      trajeto: [r.linha].filter(Boolean),
    };
  }

  // Passou do limite do Google: ordena aqui e pede o trajeto em pedaços.
  const ordenadas = otimizar ? ordenarPorProximidade(origem, destino, paradas) : paradas;
  const pontos: Ponto[] = [origem, ...ordenadas, destino];
  const trechos: { distancia_m: number; duracao_s: number }[] = [];
  const trajeto: string[] = [];
  for (let i = 0; i < pontos.length - 1; i += MAX_PARADAS + 1) {
    const pedaco = pontos.slice(i, i + MAX_PARADAS + 2);
    const r = await pedirRota(pedaco[0], pedaco.slice(1, -1), pedaco[pedaco.length - 1], false);
    trechos.push(...r.trechos);
    if (r.linha) trajeto.push(r.linha);
  }
  return {
    paradas: ordenadas.map((p, i) => ({ ...p, ...trechos[i] })),
    volta: trechos[trechos.length - 1],
    trajeto,
  };
}
