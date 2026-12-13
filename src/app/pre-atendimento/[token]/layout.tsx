import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Ficha de pré-atendimento",
  robots: { index: false },
};

export default function PreAtendimentoLayout({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-screen flex-1 flex-col bg-[#f0faf8] text-foreground">{children}</div>;
}
