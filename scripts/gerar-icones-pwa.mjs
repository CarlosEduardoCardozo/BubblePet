// Gera os ícones do app instalado (PWA) em public/icons a partir do logo
// (pata do lucide sobre o degradê roxo da marca, com o ponto amarelo).
// Rodar: node scripts/gerar-icones-pwa.mjs
import sharp from "sharp";
import { mkdir } from "node:fs/promises";

const PATA = `
  <circle cx="11" cy="4" r="2"/>
  <circle cx="18" cy="8" r="2"/>
  <circle cx="20" cy="16" r="2"/>
  <path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>`;

// escala = tamanho da pata em relação ao ícone; raio = cantos (0 = quadrado cheio,
// que o Android/iOS recortam sozinhos).
function svg({ escala, raio }) {
  const lado = 24 / escala;
  const deslocamento = (lado - 24) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lado} ${lado}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0.55" y2="1">
      <stop offset="0" stop-color="#a47bff"/>
      <stop offset="0.55" stop-color="#7c3aed"/>
      <stop offset="1" stop-color="#6322d6"/>
    </linearGradient>
  </defs>
  <rect width="${lado}" height="${lado}" rx="${lado * raio}" fill="url(#g)"/>
  <g transform="translate(${deslocamento} ${deslocamento})">
    <g fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${PATA}</g>
    <circle cx="23.2" cy="0.8" r="2.1" fill="#ffc21a"/>
  </g>
</svg>`;
}

const saidas = [
  { arquivo: "icon-192.png", tamanho: 192, escala: 0.56, raio: 0.22 },
  { arquivo: "icon-512.png", tamanho: 512, escala: 0.56, raio: 0.22 },
  // maskable: o sistema recorta em círculo/gota, então a pata fica na zona segura (80%).
  { arquivo: "icon-maskable-512.png", tamanho: 512, escala: 0.46, raio: 0 },
  // iPhone arredonda sozinho e não aceita transparência.
  { arquivo: "apple-touch-icon.png", tamanho: 180, escala: 0.52, raio: 0 },
];

await mkdir("public/icons", { recursive: true });
for (const s of saidas) {
  await sharp(Buffer.from(svg(s)), { density: 300 })
    .resize(s.tamanho, s.tamanho)
    .png()
    .toFile(`public/icons/${s.arquivo}`);
  console.log("ok", s.arquivo);
}
