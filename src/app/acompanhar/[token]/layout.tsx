import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Acompanhar o leva e traz",
  robots: { index: false },
  // O link é pessoal: não vai junto quando a página chama outros sites.
  referrer: "strict-origin-when-cross-origin",
};

export default function AcompanharLayout({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-screen flex-1 flex-col bg-[#f0faf8] text-foreground">{children}</div>;
}
