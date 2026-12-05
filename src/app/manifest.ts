import type { MetadataRoute } from "next";

// App instalável (PWA): no celular aparece "Instalar"/"Adicionar à Tela de
// Início" e o BubblePet abre em tela cheia, sem a barra do navegador.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/dashboard",
    name: "BubblePet",
    short_name: "BubblePet",
    description: "Gestão de petshops — agenda, planos e cobrança em um só lugar.",
    lang: "pt-BR",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#f7f5fc",
    theme_color: "#f7f5fc",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Segurar o ícone na tela inicial mostra esses atalhos (Android).
    shortcuts: [
      { name: "Agenda", url: "/agenda", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Hoje", url: "/hoje", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
