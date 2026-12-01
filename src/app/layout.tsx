import type { Metadata, Viewport } from "next";
import { Red_Hat_Display, Geist_Mono } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { InstalarApp } from "@/components/pwa/InstalarApp";
import "./globals.css";

const redHat = Red_Hat_Display({
  variable: "--font-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "BubblePet",
  description: "Gestão de petshops — agenda, planos e cobrança em um só lugar.",
  applicationName: "BubblePet",
  // iPhone: "Adicionar à Tela de Início" abre em tela cheia com esse nome e ícone.
  appleWebApp: { capable: true, title: "BubblePet", statusBarStyle: "default" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#f7f5fc",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="pt-BR"
      className={`${redHat.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <Toaster position="top-right" />
        <InstalarApp />
      </body>
    </html>
  );
}
