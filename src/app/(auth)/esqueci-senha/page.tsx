"use client";

import { useActionState } from "react";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { AuthShell } from "@/components/layout/AuthShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pedirRedefinicao, type PedidoState } from "./actions";

export default function EsqueciSenhaPage() {
  const [state, formAction, isPending] = useActionState<PedidoState, FormData>(pedirRedefinicao, undefined);

  return (
    <AuthShell>
      <div className="rounded-card glass p-7">
        {state?.enviado ? (
          <div className="flex flex-col gap-3">
            <span className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <MailCheck size={22} />
            </span>
            <h1 className="text-2xl font-extrabold tracking-tight">Confira seu e-mail</h1>
            <p className="text-[15px] font-medium text-muted-foreground">
              Se existir uma conta com esse e-mail, enviamos um link para criar uma senha nova. Ele vale por 1 hora.
              Olhe também a caixa de spam.
            </p>
            <p className="text-sm text-muted-foreground">
              Usuário da equipe? Peça para o dono do petshop trocar sua senha em Equipe.
            </p>
            <Button nativeButton={false} variant="outline" render={<Link href="/login" />} className="mt-2">
              Voltar para o login
            </Button>
          </div>
        ) : (
          <>
            <h1 className="text-3xl font-extrabold tracking-tight">Esqueci minha senha</h1>
            <p className="mt-1.5 text-[15px] font-medium text-muted-foreground">
              Digite o e-mail da sua conta. Vamos mandar um link para você criar uma senha nova.
            </p>
            <form action={formAction} className="mt-6 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="email">E-mail</Label>
                <Input id="email" name="email" type="email" autoComplete="email" autoFocus placeholder="voce@petshop.com" required />
              </div>
              {state?.error && (
                <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {state.error}
                </p>
              )}
              <Button type="submit" size="lg" disabled={isPending} className="mt-2">
                {isPending ? "Enviando..." : "Enviar link"}
              </Button>
            </form>
          </>
        )}
      </div>
      <p className="mt-4 text-center text-sm text-muted-foreground">
        Lembrou?{" "}
        <Link href="/login" className="font-medium text-primary hover:underline">
          Entrar
        </Link>
      </p>
    </AuthShell>
  );
}
