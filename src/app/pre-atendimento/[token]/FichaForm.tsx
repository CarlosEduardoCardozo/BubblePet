"use client";

import { useRef, useState, useTransition } from "react";
import { CheckCircle2, Loader2, Plus, Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  COMO_CONHECEU,
  ESPECIES,
  MAX_PETS_FICHA,
  PORTES,
  SEXOS,
  SIM_NAO,
  TEMPERAMENTOS,
  type Ficha,
  type FichaPet,
} from "@/lib/pre-atendimento";
import { enviarFicha } from "./actions";

const petVazio = (): FichaPet => ({
  nome: "",
  especie: "cachorro",
  raca: "",
  porte: "",
  sexo: "",
  nascimento: "",
  castrado: "",
  vacinas: "",
  temperamento: "",
  saude: "",
});

type Opcao = { readonly value: string; readonly label: string };

/** Botões de escolha: no celular é mais rápido que abrir uma lista. */
function Escolha({
  rotulo,
  opcoes,
  valor,
  onChange,
  opcional = true,
}: {
  rotulo: string;
  opcoes: readonly Opcao[];
  valor: string;
  onChange: (v: string) => void;
  opcional?: boolean;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{rotulo}</legend>
      <div className="flex flex-wrap gap-2">
        {opcoes.map((o) => {
          const ativo = valor === o.value;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={ativo}
              onClick={() => onChange(ativo && opcional ? "" : o.value)}
              className={`rounded-full border px-3.5 py-1.5 text-sm transition-colors ${
                ativo ? "border-primary bg-primary text-primary-foreground" : "border-border bg-white hover:bg-muted"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function Campo({
  id,
  rotulo,
  children,
  dica,
}: {
  id: string;
  rotulo: string;
  children: React.ReactNode;
  dica?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      {children}
      {dica && <span className="text-xs text-muted-foreground">{dica}</span>}
    </div>
  );
}

const cartao = "flex flex-col gap-4 rounded-2xl bg-white p-4 shadow-sm";
const campo = "h-11 rounded-xl bg-white text-base";

export function FichaForm({
  token,
  nomeInicial,
  telefoneInicial,
  petshopNome,
}: {
  token: string;
  nomeInicial: string;
  telefoneInicial: string;
  petshopNome: string;
}) {
  const [tutor, setTutor] = useState<Ficha["tutor"]>({
    nome: nomeInicial,
    telefone: telefoneInicial,
    email: "",
    cpf: "",
    endereco: "",
    bairro: "",
    cidade: "",
    complemento: "",
    referencia: "",
  });
  const [pets, setPets] = useState<FichaPet[]>([petVazio()]);
  const [comoConheceu, setComoConheceu] = useState("");
  const [autorizaFotos, setAutorizaFotos] = useState(true);
  const [observacoes, setObservacoes] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviado, setEnviado] = useState(false);
  const [pendente, startTransition] = useTransition();
  const [cep, setCep] = useState("");
  const [avisoCep, setAvisoCep] = useState<{ texto: string; erro?: boolean } | null>(null);
  const ruaRef = useRef<HTMLInputElement>(null);
  const ultimoCep = useRef("");

  // Ao completar os 8 números do CEP, busca rua, bairro e cidade no ViaCEP.
  // O CEP não é salvo: só ajuda a preencher o endereço.
  async function mudarCep(valor: string) {
    const numeros = valor.replace(/\D/g, "").slice(0, 8);
    setCep(numeros.length > 5 ? `${numeros.slice(0, 5)}-${numeros.slice(5)}` : numeros);
    if (numeros.length < 8) {
      ultimoCep.current = "";
      setAvisoCep(null);
      return;
    }
    if (numeros === ultimoCep.current) return;
    ultimoCep.current = numeros;
    setAvisoCep({ texto: "Buscando endereço..." });
    try {
      const r = await fetch(`https://viacep.com.br/ws/${numeros}/json/`);
      const j = (await r.json()) as { erro?: boolean | string; logradouro?: string; bairro?: string; localidade?: string };
      if (ultimoCep.current !== numeros) return;
      if (j.erro) {
        setAvisoCep({ texto: "CEP não encontrado. Preencha o endereço à mão.", erro: true });
        return;
      }
      setTutor((t) => ({
        ...t,
        endereco: j.logradouro ? `${j.logradouro}, ` : t.endereco,
        bairro: j.bairro || t.bairro,
        cidade: j.localidade || t.cidade,
      }));
      setAvisoCep(j.logradouro ? { texto: "Endereço encontrado. Complete com o número." } : null);
      if (j.logradouro) {
        requestAnimationFrame(() => {
          const campoRua = ruaRef.current;
          if (!campoRua) return;
          campoRua.focus();
          campoRua.setSelectionRange(campoRua.value.length, campoRua.value.length);
        });
      }
    } catch {
      if (ultimoCep.current === numeros) {
        setAvisoCep({ texto: "Não deu para buscar o CEP agora. Preencha o endereço à mão.", erro: true });
      }
    }
  }

  const setT = (campo: keyof Ficha["tutor"]) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setTutor((t) => ({ ...t, [campo]: e.target.value }));
  const setPet = (i: number, parte: Partial<FichaPet>) =>
    setPets((lista) => lista.map((p, j) => (j === i ? { ...p, ...parte } : p)));

  function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    const ficha: Ficha = {
      tutor,
      pets,
      como_conheceu: comoConheceu,
      autoriza_fotos: autorizaFotos,
      observacoes,
    };
    startTransition(async () => {
      const r = await enviarFicha(token, ficha);
      if (r.ok) {
        setEnviado(true);
        window.scrollTo({ top: 0 });
      } else {
        setErro(r.erro);
      }
    });
  }

  if (enviado) {
    const nomes = pets.map((p) => p.nome).join(", ");
    return (
      <section className={`${cartao} items-center py-10 text-center`}>
        <span className="flex size-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
          <CheckCircle2 size={28} />
        </span>
        <h2 className="text-lg font-semibold">Ficha enviada!</h2>
        <p className="text-sm text-muted-foreground">
          Obrigado, {tutor.nome.split(" ")[0]}. O {petshopNome} já tem os dados de {nomes}. Pode fechar esta tela.
        </p>
      </section>
    );
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      <section className={cartao}>
        <h2 className="text-base font-semibold">Seus dados</h2>
        <Campo id="nome" rotulo="Nome completo *">
          <Input id="nome" className={campo} value={tutor.nome} onChange={setT("nome")} required autoComplete="name" />
        </Campo>
        <Campo id="telefone" rotulo="WhatsApp *" dica="É por ele que você recebe os avisos do petshop.">
          <Input
            id="telefone"
            className={campo}
            value={tutor.telefone}
            onChange={setT("telefone")}
            required
            inputMode="tel"
            autoComplete="tel"
            placeholder="(47) 99999-9999"
          />
        </Campo>
        <Campo id="email" rotulo="E-mail">
          <Input id="email" className={campo} type="email" value={tutor.email} onChange={setT("email")} autoComplete="email" />
        </Campo>
        <Campo id="cpf" rotulo="CPF" dica="Opcional. Usado só para nota fiscal.">
          <Input id="cpf" className={campo} value={tutor.cpf} onChange={setT("cpf")} inputMode="numeric" placeholder="000.000.000-00" />
        </Campo>
      </section>

      <section className={cartao}>
        <h2 className="text-base font-semibold">Endereço</h2>
        <p className="-mt-2 text-xs text-muted-foreground">Opcional. Preencha se for usar o leva e traz.</p>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cep">CEP</Label>
          <Input
            id="cep"
            className={`${campo} max-w-40`}
            value={cep}
            onChange={(e) => mudarCep(e.target.value)}
            inputMode="numeric"
            autoComplete="postal-code"
            placeholder="00000-000"
          />
          {avisoCep ? (
            <span className={`text-xs ${avisoCep.erro ? "text-destructive" : "text-muted-foreground"}`}>{avisoCep.texto}</span>
          ) : (
            <span className="text-xs text-muted-foreground">Digite o CEP e a rua, o bairro e a cidade aparecem sozinhos.</span>
          )}
        </div>
        <Campo id="endereco" rotulo="Rua e número">
          <Input
            ref={ruaRef}
            id="endereco"
            className={campo}
            value={tutor.endereco}
            onChange={setT("endereco")}
            autoComplete="street-address"
          />
        </Campo>
        <div className="grid grid-cols-2 gap-3">
          <Campo id="bairro" rotulo="Bairro">
            <Input id="bairro" className={campo} value={tutor.bairro} onChange={setT("bairro")} />
          </Campo>
          <Campo id="cidade" rotulo="Cidade">
            <Input id="cidade" className={campo} value={tutor.cidade} onChange={setT("cidade")} autoComplete="address-level2" />
          </Campo>
        </div>
        <Campo id="complemento" rotulo="Complemento">
          <Input id="complemento" className={campo} value={tutor.complemento} onChange={setT("complemento")} placeholder="Apto, bloco..." />
        </Campo>
        <Campo id="referencia" rotulo="Ponto de referência">
          <Input id="referencia" className={campo} value={tutor.referencia} onChange={setT("referencia")} />
        </Campo>
      </section>

      {pets.map((pet, i) => (
        <section key={i} className={cartao}>
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">{pets.length > 1 ? `Pet ${i + 1}` : "Seu pet"}</h2>
            {pets.length > 1 && (
              <button
                type="button"
                onClick={() => setPets((lista) => lista.filter((_, j) => j !== i))}
                className="inline-flex items-center gap-1 text-sm text-destructive"
              >
                <Trash2 size={15} /> Remover
              </button>
            )}
          </div>
          <Campo id={`pet-${i}-nome`} rotulo="Nome do pet *">
            <Input id={`pet-${i}-nome`} className={campo} value={pet.nome} onChange={(e) => setPet(i, { nome: e.target.value })} required />
          </Campo>
          <Escolha
            rotulo="Espécie *"
            opcoes={ESPECIES}
            valor={pet.especie}
            opcional={false}
            onChange={(v) => setPet(i, { especie: v as FichaPet["especie"] })}
          />
          <Campo id={`pet-${i}-raca`} rotulo="Raça">
            <Input id={`pet-${i}-raca`} className={campo} value={pet.raca} onChange={(e) => setPet(i, { raca: e.target.value })} placeholder="Ex: Shih-tzu, SRD" />
          </Campo>
          <Escolha rotulo="Porte" opcoes={PORTES} valor={pet.porte} onChange={(v) => setPet(i, { porte: v })} />
          <Escolha rotulo="Sexo" opcoes={SEXOS} valor={pet.sexo} onChange={(v) => setPet(i, { sexo: v })} />
          <Campo id={`pet-${i}-nascimento`} rotulo="Data de nascimento" dica="Se não souber o dia, use uma data aproximada.">
            <Input
              id={`pet-${i}-nascimento`}
              className={campo}
              type="date"
              max={new Date().toISOString().slice(0, 10)}
              value={pet.nascimento}
              onChange={(e) => setPet(i, { nascimento: e.target.value })}
            />
          </Campo>
          <Escolha rotulo="É castrado?" opcoes={SIM_NAO} valor={pet.castrado} onChange={(v) => setPet(i, { castrado: v })} />
          <Escolha rotulo="Vacinas em dia?" opcoes={SIM_NAO} valor={pet.vacinas} onChange={(v) => setPet(i, { vacinas: v })} />
          <Escolha rotulo="Temperamento" opcoes={TEMPERAMENTOS} valor={pet.temperamento} onChange={(v) => setPet(i, { temperamento: v })} />
          <Campo id={`pet-${i}-saude`} rotulo="Saúde, alergias ou cuidados especiais">
            <Textarea
              id={`pet-${i}-saude`}
              className="min-h-20 rounded-xl bg-white text-base"
              value={pet.saude}
              onChange={(e) => setPet(i, { saude: e.target.value })}
              placeholder="Ex: alergia a shampoo, problema de pele, otite, cardíaco..."
              maxLength={400}
            />
          </Campo>
        </section>
      ))}

      {pets.length < MAX_PETS_FICHA && (
        <button
          type="button"
          onClick={() => setPets((lista) => [...lista, petVazio()])}
          className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-dashed border-primary/50 bg-white/60 text-sm font-semibold text-primary"
        >
          <Plus size={18} /> Adicionar outro pet
        </button>
      )}

      <section className={cartao}>
        <h2 className="text-base font-semibold">Para finalizar</h2>
        <Escolha rotulo="Como conheceu o petshop?" opcoes={COMO_CONHECEU} valor={comoConheceu} onChange={setComoConheceu} />
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-5 accent-[var(--primary)]"
            checked={autorizaFotos}
            onChange={(e) => setAutorizaFotos(e.target.checked)}
          />
          Autorizo o petshop a postar fotos do meu pet nas redes sociais.
        </label>
        <Campo id="observacoes" rotulo="Algo mais que devemos saber?">
          <Textarea
            id="observacoes"
            className="min-h-20 rounded-xl bg-white text-base"
            value={observacoes}
            onChange={(e) => setObservacoes(e.target.value)}
            maxLength={500}
          />
        </Campo>
      </section>

      {erro && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {erro}
        </p>
      )}

      <Button type="submit" disabled={pendente} className="h-12 rounded-2xl text-base font-semibold">
        {pendente ? <Loader2 size={18} className="animate-spin" /> : null}
        {pendente ? "Enviando..." : "Enviar ficha"}
      </Button>
    </form>
  );
}
