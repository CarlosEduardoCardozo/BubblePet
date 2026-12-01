"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { AuthShell } from "@/components/layout/AuthShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";

type Etapa = "lendo" | "pronto" | "invalido" | "salvo";

/**
 * Aberta pelo link do e-mail. O link traz a sessão no endereço
 * (#access_token=...&type=recovery) ou um ?code= (fluxo PKCE); com ela a
 * pessoa cria a senha nova. Quem já está logado também pode trocar aqui.
 */
export default function RedefinirSenhaPage() {
  const router = useRouter();
  const [etapa, setEtapa] = useState<Etapa>("lendo");
  const [motivo, setMotivo] = useState<string | null>(null);
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [mostrar, setMostrar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    (async () => {
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const query = new URLSearchParams(window.location.search);
      const erroLink = hash.get("error_description") ?? query.get("error_description");
      if (erroLink) {
        setMotivo(/expired|invalid/i.test(erroLink) ? "O link expirou ou já foi usado." : erroLink);
        setEtapa("invalido");
        return;
      }
      const accessToken = hash.get("access_token");
      const refreshToken = hash.get("refresh_token");
      const code = query.get("code");
      if (accessToken && refreshToken) {
        const { error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
        // Tira os tokens do endereço (não ficam no histórico).
        window.history.replaceState(null, "", "/redefinir-senha");
        if (error) {
          setMotivo("O link expirou ou já foi usado.");
          setEtapa("invalido");
          return;
        }
        setEtapa("pronto");
        return;
      }
      if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        window.history.replaceState(null, "", "/redefinir-senha");
        if (error) {
          setMotivo("Abra o link no mesmo navegador em que pediu, ou peça um link novo.");
          setEtapa("invalido");
          return;
        }
        setEtapa("pronto");
        return;
      }
      // Sem link: só segue se já estiver logado.
      const { data } = await supabase.auth.getUser();
      setEtapa(data.user ? "pronto" : "invalido");
      if (!data.user) setMotivo("Esse endereço precisa do link que chegou no seu e-mail.");
    })();
  }, []);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    if (senha.length < 8) return setErro("A senha precisa de pelo menos 8 caracteres.");
    if (senha.length > 72) return setErro("A senha pode ter no máximo 72 caracteres.");
    if (senha !== confirmacao) return setErro("As duas senhas não são iguais.");
    setSalvando(true);
    const { error } = await createClient().auth.updateUser({ password: senha });
    setSalvando(false);
    if (error) {
      setErro(
        /different from the old|same/i.test(error.message)
          ? "A senha nova precisa ser diferente da antiga."
          : /session|expired|jwt/i.test(error.message)
            ? "O link expirou. Peça um link novo."
            : "Não foi possível salvar a senha. Tente de novo."
      );
      return;
    }
    setEtapa("salvo");
    setTimeout(() => router.replace("/dashboard"), 1500);
  }

  return (
    <AuthShell>
      <div className="rounded-card glass p-7">
        {etapa === "lendo" && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 size={16} className="animate-spin" /> Conferindo o link...
          </p>
        )}

        {etapa === "invalido" && (
          <div className="flex flex-col gap-3">
            <h1 className="text-2xl font-extrabold tracking-tight">Link inválido</h1>
            <p className="text-[15px] font-medium text-muted-foreground">{motivo}</p>
            <Button nativeButton={false} render={<Link href="/esqueci-senha" />} className="mt-2">
              Pedir um link novo
            </Button>
          </div>
        )}

        {etapa === "salvo" && (
          <div className="flex flex-col gap-2">
            <h1 className="text-2xl font-extrabold tracking-tight">Senha alterada</h1>
            <p className="text-[15px] font-medium text-muted-foreground">Entrando no painel...</p>
          </div>
        )}

        {etapa === "pronto" && (
          <>
            <h1 className="text-3xl font-extrabold tracking-tight">Criar senha nova</h1>
            <p className="mt-1.5 text-[15px] font-medium text-muted-foreground">Use pelo menos 8 caracteres.</p>
            <form onSubmit={salvar} className="mt-6 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="senha">Senha nova</Label>
                <div className="relative">
                  <Input
                    id="senha"
                    type={mostrar ? "text" : "password"}
                    autoComplete="new-password"
                    value={senha}
                    onChange={(e) => setSenha(e.target.value)}
                    autoFocus
                    required
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setMostrar((v) => !v)}
                    aria-label={mostrar ? "Ocultar senha" : "Mostrar senha"}
                    className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-[6px] text-muted-foreground hover:text-foreground"
                  >
                    {mostrar ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="confirmacao">Repita a senha</Label>
                <Input
                  id="confirmacao"
                  type={mostrar ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmacao}
                  onChange={(e) => setConfirmacao(e.target.value)}
                  required
                />
              </div>
              {erro && (
                <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {erro}
                </p>
              )}
              <Button type="submit" size="lg" disabled={salvando} className="mt-2">
                {salvando ? "Salvando..." : "Salvar senha nova"}
              </Button>
            </form>
          </>
        )}
      </div>
    </AuthShell>
  );
}
