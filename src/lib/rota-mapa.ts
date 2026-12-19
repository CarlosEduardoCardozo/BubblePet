/**
 * Rota no mapa do leva e traz: ordem das paradas, previsão de chegada e linha
 * do trajeto. Puro: servidor e navegador.
 */
import { estadoBusca, estadoEntrega, type Transporte } from "@/lib/leva-traz";

export type Lado = "busca" | "entrega";
export type Ponto = { lat: number; lng: number };

/** Uma parada = um endereço (dois pets da mesma casa são uma parada só). */
export type ParadaViagem = Ponto & {
  chave: string;
  agendamento_ids: string[];
  endereco: string;
  aproximado: boolean;
  /** Trecho que termina nesta parada. */
  distancia_m: number;
  duracao_s: number;
};

export type LinhaViagem = {
  id: string;
  dia: string;
  lado: Lado;
  rota_id: string | null;
  partida: string;
  partida_lat: number;
  partida_lng: number;
  chegada: string;
  chegada_lat: number;
  chegada_lng: number;
  paradas: ParadaViagem[];
  volta_distancia_m: number;
  volta_duracao_s: number;
  trajeto: string[];
  motorista_id: string | null;
  calculada_em: string;
  iniciada_em: string | null;
  finalizada_em: string | null;
  posicao_lat: number | null;
  posicao_lng: number | null;
  posicao_em: string | null;
};

export const COLUNAS_VIAGEM =
  "id, dia, lado, rota_id, partida, partida_lat, partida_lng, chegada, chegada_lat, chegada_lng, paradas, volta_distancia_m, volta_duracao_s, trajeto, motorista_id, calculada_em, iniciada_em, finalizada_em, posicao_lat, posicao_lng, posicao_em";

/** Tempo médio na porta: chamar, pegar o pet, foto. */
export const SEGUNDOS_POR_PARADA = 180;
/** Posição mais velha que isso não vale mais. */
export const POSICAO_VALE_MS = 10 * 60_000;

export function chaveEndereco(endereco: string): string {
  return endereco
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 300);
}

/** Distância em linha reta, em metros. */
export function distanciaReta(a: Ponto, b: Ponto): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Ordem curta em linha reta (vizinho mais próximo + troca de trechos). Usada
 * quando a rota passa do limite de paradas que o Google otimiza de uma vez.
 */
export function ordenarPorProximidade<T extends Ponto>(origem: Ponto, destino: Ponto, paradas: T[]): T[] {
  const restam = [...paradas];
  const ordem: T[] = [];
  let atual: Ponto = origem;
  while (restam.length) {
    let melhor = 0;
    for (let i = 1; i < restam.length; i++) {
      if (distanciaReta(atual, restam[i]) < distanciaReta(atual, restam[melhor])) melhor = i;
    }
    const [proxima] = restam.splice(melhor, 1);
    ordem.push(proxima);
    atual = proxima;
  }
  const em = (i: number): Ponto => (i < 0 ? origem : i >= ordem.length ? destino : ordem[i]);
  let melhorou = true;
  for (let volta = 0; melhorou && volta < 50; volta++) {
    melhorou = false;
    for (let i = 0; i < ordem.length - 1; i++) {
      for (let j = i + 1; j < ordem.length; j++) {
        const antes = distanciaReta(em(i - 1), em(i)) + distanciaReta(em(j), em(j + 1));
        const depois = distanciaReta(em(i - 1), em(j)) + distanciaReta(em(i), em(j + 1));
        if (depois < antes - 0.5) {
          ordem.splice(i, j - i + 1, ...ordem.slice(i, j + 1).reverse());
          melhorou = true;
        }
      }
    }
  }
  return ordem;
}

/** O motorista já passou por este pet (pegou, entregou ou não conseguiu)? */
export function passagemFeita(t: Transporte, etapa: string | null, lado: Lado): { feita: boolean; em: string | null } {
  if (lado === "busca") {
    const feita = ["buscado", "no_petshop", "falhou"].includes(estadoBusca(t, etapa));
    return { feita, em: feita ? (t.buscadoEm ?? t.buscaFalhouEm ?? t.noPetshopEm) : null };
  }
  const feita = ["entregue", "falhou"].includes(estadoEntrega(t));
  return { feita, em: feita ? (t.entregueEm ?? t.entregaFalhouEm) : null };
}

export type Passagens = Map<string, { feita: boolean; em: string | null }>;

export type ParadaComPrevisao = ParadaViagem & { feita: boolean; previsao: string | null };

/**
 * Hora prevista em cada parada que falta. Conta a partir da última parada
 * feita (ou do início da rota; ou de agora, se ela ainda não começou) e nunca
 * promete um horário que já passou. Atendimento que saiu do dia conta como feito.
 */
export function preverChegadas(
  viagem: Pick<LinhaViagem, "paradas" | "volta_duracao_s" | "iniciada_em" | "calculada_em">,
  passagens: Passagens,
  agora: Date
): { paradas: ParadaComPrevisao[]; volta: string } {
  const agoraMs = agora.getTime();
  const feitas = viagem.paradas.map((p) => p.agendamento_ids.every((id) => passagens.get(id)?.feita ?? true));

  let relogio = agoraMs;
  if (viagem.iniciada_em) {
    const marcos = [viagem.iniciada_em, viagem.calculada_em];
    for (const p of viagem.paradas) for (const id of p.agendamento_ids) marcos.push(passagens.get(id)?.em ?? "");
    relogio = Math.max(...marcos.filter(Boolean).map((m) => new Date(m).getTime()).filter((ms) => ms <= agoraMs), 0) || agoraMs;
  }

  const paradas = viagem.paradas.map((p, i): ParadaComPrevisao => {
    if (feitas[i]) return { ...p, feita: true, previsao: null };
    relogio = Math.max(relogio + p.duracao_s * 1000, agoraMs);
    const previsao = new Date(relogio).toISOString();
    relogio += SEGUNDOS_POR_PARADA * 1000;
    return { ...p, feita: false, previsao };
  });
  return { paradas, volta: new Date(Math.max(relogio + viagem.volta_duracao_s * 1000, agoraMs)).toISOString() };
}

/** O que a tela do motorista recebe. */
export type ViagemTela = Omit<LinhaViagem, "paradas"> & { paradas: ParadaComPrevisao[]; voltaPrevista: string };

export function montarViagem(linha: LinhaViagem, passagens: Passagens, agora: Date): ViagemTela {
  const { paradas, volta } = preverChegadas(linha, passagens, agora);
  return { ...linha, paradas, voltaPrevista: volta };
}

export function posicaoAtual(
  v: Pick<LinhaViagem, "posicao_lat" | "posicao_lng" | "posicao_em">,
  agora: Date
): Ponto | null {
  if (v.posicao_lat == null || v.posicao_lng == null || !v.posicao_em) return null;
  if (agora.getTime() - new Date(v.posicao_em).getTime() > POSICAO_VALE_MS) return null;
  return { lat: v.posicao_lat, lng: v.posicao_lng };
}

/** Linha codificada do Google → pontos. */
export function decodificarTrajeto(codigo: string): Ponto[] {
  const pontos: Ponto[] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const proximo = () => {
    let resultado = 0;
    let desloca = 0;
    let byte: number;
    do {
      byte = codigo.charCodeAt(i++) - 63;
      resultado |= (byte & 0x1f) << desloca;
      desloca += 5;
    } while (byte >= 0x20 && i < codigo.length);
    return resultado & 1 ? ~(resultado >> 1) : resultado >> 1;
  };
  while (i < codigo.length) {
    lat += proximo();
    lng += proximo();
    pontos.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return pontos;
}

export function rotuloDistancia(m: number): string {
  if (m < 950) return `${Math.round(m / 50) * 50} m`;
  return `${(m / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km`;
}

export function rotuloDuracao(s: number): string {
  const min = Math.max(1, Math.round(s / 60));
  if (min < 60) return `${min} min`;
  return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`;
}

export function linkNavegar(p: Ponto): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=driving&dir_action=navigate`;
}
