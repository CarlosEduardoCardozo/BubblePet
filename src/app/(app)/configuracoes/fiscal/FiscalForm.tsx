"use client";

import { useState, useTransition } from "react";
import { DateTime } from "luxon";
import { toast } from "sonner";
import { FileKey2, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FormSelect } from "@/components/shared/FormSelect";
import { Alternar } from "@/components/shared/Alternar";
import { cn } from "@/lib/utils";
import { salvarFiscal, type FormFiscal } from "./actions";

export type DadosFiscais = {
  ambiente: "homologacao" | "producao";
  cnpj: string | null;
  razao_social: string | null;
  nome_fantasia: string | null;
  inscricao_estadual: string | null;
  inscricao_municipal: string | null;
  regime_tributario: number | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  municipio: string | null;
  codigo_municipio: string | null;
  uf: string | null;
  cep: string | null;
  email: string | null;
  telefone: string | null;
  habilita_nfse: boolean;
  nfse_nacional: boolean;
  habilita_nfce: boolean;
  habilita_nfe: boolean;
  recebe_nfe: boolean;
  nfe_recebimento_desde: string | null;
  item_lista_servico: string | null;
  codigo_tributario_municipio: string | null;
  codigo_tributacao_nacional_iss: string | null;
  codigo_cnae: string | null;
  aliquota_iss: number | string | null;
  iss_retido: boolean;
  natureza_operacao_nfse: string;
  discriminacao_padrao: string | null;
  cfop_padrao: string;
  icms_situacao_padrao: string;
  icms_origem_padrao: number;
  pis_cofins_situacao_padrao: string;
  certificado_valido_ate: string | null;
  certificado_cnpj: string | null;
  csc_configurado: boolean;
  sincronizado_em: string | null;
  erro_sincronizacao: string | null;
};

const REGIMES = [
  { value: "1", label: "Simples Nacional" },
  { value: "4", label: "MEI" },
  { value: "2", label: "Simples Nacional, excesso de sublimite" },
  { value: "3", label: "Regime normal (Lucro Presumido/Real)" },
];

const NATUREZAS = [
  { value: "1", label: "Tributação no município" },
  { value: "2", label: "Tributação fora do município" },
  { value: "3", label: "Isenção" },
  { value: "4", label: "Imune" },
  { value: "5", label: "Exigibilidade suspensa (judicial)" },
  { value: "6", label: "Exigibilidade suspensa (administrativa)" },
];

const ORIGENS = [
  { value: "0", label: "0 · Nacional" },
  { value: "1", label: "1 · Estrangeira, importação direta" },
  { value: "2", label: "2 · Estrangeira, mercado interno" },
  { value: "3", label: "3 · Nacional, importado acima de 40%" },
  { value: "4", label: "4 · Nacional, processo produtivo básico" },
  { value: "5", label: "5 · Nacional, importado até 40%" },
  { value: "6", label: "6 · Estrangeira sem similar, importação direta" },
  { value: "7", label: "7 · Estrangeira sem similar, mercado interno" },
  { value: "8", label: "8 · Nacional, importado acima de 70%" },
];

function inicial(d: DadosFiscais, nome: string, telefone: string): FormFiscal {
  return {
    ambiente: d.ambiente,
    cnpj: d.cnpj ?? "",
    razao_social: d.razao_social ?? nome,
    nome_fantasia: d.nome_fantasia ?? nome,
    inscricao_estadual: d.inscricao_estadual ?? "",
    inscricao_municipal: d.inscricao_municipal ?? "",
    regime_tributario: String(d.regime_tributario ?? 1),
    logradouro: d.logradouro ?? "",
    numero: d.numero ?? "",
    complemento: d.complemento ?? "",
    bairro: d.bairro ?? "",
    municipio: d.municipio ?? "",
    codigo_municipio: d.codigo_municipio ?? "",
    uf: d.uf ?? "",
    cep: d.cep ?? "",
    email: d.email ?? "",
    telefone: d.telefone ?? telefone,
    habilita_nfse: d.habilita_nfse,
    nfse_nacional: d.nfse_nacional,
    habilita_nfce: d.habilita_nfce,
    habilita_nfe: d.habilita_nfe,
    recebe_nfe: d.recebe_nfe,
    item_lista_servico: d.item_lista_servico ?? "05.08",
    codigo_tributario_municipio: d.codigo_tributario_municipio ?? "",
    codigo_tributacao_nacional_iss: d.codigo_tributacao_nacional_iss ?? "",
    codigo_cnae: d.codigo_cnae ?? "",
    aliquota_iss: d.aliquota_iss === null ? "" : String(d.aliquota_iss),
    iss_retido: d.iss_retido,
    natureza_operacao_nfse: (d.natureza_operacao_nfse ?? "1") as FormFiscal["natureza_operacao_nfse"],
    discriminacao_padrao: d.discriminacao_padrao ?? "",
    cfop_padrao: d.cfop_padrao,
    icms_situacao_padrao: d.icms_situacao_padrao,
    icms_origem_padrao: String(d.icms_origem_padrao),
    pis_cofins_situacao_padrao: d.pis_cofins_situacao_padrao,
  };
}

function lerArquivoBase64(arquivo: File): Promise<string> {
  return new Promise((ok, erro) => {
    const leitor = new FileReader();
    leitor.onload = () => ok(String(leitor.result).replace(/^data:[^,]*,/, ""));
    leitor.onerror = () => erro(leitor.error);
    leitor.readAsDataURL(arquivo);
  });
}

function Secao({ titulo, descricao, children }: { titulo: string; descricao?: string; children: React.ReactNode }) {
  return (
    <section className="glass flex flex-col gap-4 rounded-card p-5">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-base font-bold">{titulo}</h2>
        {descricao && <p className="text-sm text-muted-foreground">{descricao}</p>}
      </div>
      {children}
    </section>
  );
}

function Campo({
  id,
  rotulo,
  dica,
  className,
  children,
}: {
  id: string;
  rotulo: string;
  dica?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id}>{rotulo}</Label>
      {children}
      {dica && <span className="text-xs text-muted-foreground">{dica}</span>}
    </div>
  );
}

function Interruptor({
  ligado,
  onChange,
  titulo,
  descricao,
  disabled,
}: {
  ligado: boolean;
  onChange: (v: boolean) => void;
  titulo: string;
  descricao: string;
  disabled?: boolean;
}) {
  return (
    <label className={cn("flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5", disabled && "opacity-50")}>
      <span className="flex flex-col">
        <span className="text-sm font-medium">{titulo}</span>
        <span className="text-xs text-muted-foreground">{descricao}</span>
      </span>
      <Alternar ligado={ligado} onChange={onChange} rotulo={titulo} disabled={disabled} />
    </label>
  );
}

export function FiscalForm({
  dados,
  nomePetshop,
  telefonePetshop,
}: {
  dados: DadosFiscais;
  nomePetshop: string;
  telefonePetshop: string;
}) {
  const [f, setF] = useState<FormFiscal>(() => inicial(dados, nomePetshop, telefonePetshop));
  const [certificado, setCertificado] = useState<{ nome: string; base64: string } | null>(null);
  const [senha, setSenha] = useState("");
  const [csc, setCsc] = useState("");
  const [idCsc, setIdCsc] = useState("");
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [isPending, startTransition] = useTransition();

  const set = <K extends keyof FormFiscal>(k: K, v: FormFiscal[K]) => setF((atual) => ({ ...atual, [k]: v }));
  const texto = (k: keyof FormFiscal) => ({
    id: `f-${k}`,
    value: String(f[k] ?? ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value as never),
  });

  async function buscarCep() {
    const cep = String(f.cep).replace(/\D/g, "");
    if (cep.length !== 8) {
      toast.error("Digite os 8 números do CEP.");
      return;
    }
    setBuscandoCep(true);
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const j = (await r.json()) as Record<string, string | boolean>;
      if (j.erro) toast.error("CEP não encontrado.");
      else {
        setF((a) => ({
          ...a,
          logradouro: (j.logradouro as string) || a.logradouro,
          bairro: (j.bairro as string) || a.bairro,
          municipio: (j.localidade as string) || a.municipio,
          uf: (j.uf as string) || a.uf,
          codigo_municipio: (j.ibge as string) || a.codigo_municipio,
        }));
      }
    } catch {
      toast.error("Não foi possível buscar o CEP agora. Preencha à mão.");
    } finally {
      setBuscandoCep(false);
    }
  }

  async function escolherCertificado(arquivo: File | undefined) {
    if (!arquivo) return;
    if (!/\.(pfx|p12)$/i.test(arquivo.name)) {
      toast.error("Envie o certificado A1 (arquivo .pfx ou .p12).");
      return;
    }
    setCertificado({ nome: arquivo.name, base64: await lerArquivoBase64(arquivo) });
  }

  function salvar() {
    startTransition(async () => {
      const r = await salvarFiscal(f, {
        certificadoBase64: certificado?.base64 ?? null,
        senhaCertificado: certificado ? senha : null,
        csc: csc.trim() || null,
        idTokenCsc: idCsc.trim() || null,
      });
      if ("error" in r) {
        toast.error(r.error);
        return;
      }
      toast.success("Dados fiscais salvos e enviados para a Focus.");
      for (const aviso of r.avisos) toast.warning(aviso);
      setCertificado(null);
      setSenha("");
      setCsc("");
      setIdCsc("");
    });
  }

  const validade = dados.certificado_valido_ate ? DateTime.fromISO(dados.certificado_valido_ate) : null;
  const vencendo = validade ? validade.diffNow("days").days < 30 : false;
  const nacional = f.nfse_nacional;

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
      <div className="flex flex-col gap-6">
        <Secao titulo="Empresa" descricao="Como está no cartão CNPJ e no cadastro da prefeitura e da SEFAZ.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="f-cnpj" rotulo="CNPJ">
              <Input {...texto("cnpj")} inputMode="numeric" placeholder="00.000.000/0001-00" />
            </Campo>
            <Campo id="f-regime_tributario" rotulo="Regime tributário">
              <FormSelect
                id="f-regime_tributario"
                value={String(f.regime_tributario)}
                onValueChange={(v) => set("regime_tributario", v)}
                options={REGIMES}
              />
            </Campo>
            <Campo id="f-razao_social" rotulo="Razão social">
              <Input {...texto("razao_social")} maxLength={120} />
            </Campo>
            <Campo id="f-nome_fantasia" rotulo="Nome fantasia">
              <Input {...texto("nome_fantasia")} maxLength={120} />
            </Campo>
            <Campo id="f-inscricao_estadual" rotulo="Inscrição estadual" dica="Obrigatória para cupom fiscal e NF-e.">
              <Input {...texto("inscricao_estadual")} maxLength={20} />
            </Campo>
            <Campo id="f-inscricao_municipal" rotulo="Inscrição municipal" dica="Obrigatória para a nota de serviço.">
              <Input {...texto("inscricao_municipal")} maxLength={20} />
            </Campo>
          </div>
          <div className="grid gap-4 sm:grid-cols-[180px_1fr_120px]">
            <Campo id="f-cep" rotulo="CEP">
              <div className="flex gap-1.5">
                <Input {...texto("cep")} inputMode="numeric" maxLength={9} />
                <Button type="button" variant="outline" size="icon" onClick={buscarCep} disabled={buscandoCep} aria-label="Buscar CEP">
                  {buscandoCep ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
                </Button>
              </div>
            </Campo>
            <Campo id="f-logradouro" rotulo="Rua">
              <Input {...texto("logradouro")} maxLength={120} />
            </Campo>
            <Campo id="f-numero" rotulo="Número">
              <Input {...texto("numero")} maxLength={20} placeholder="SN" />
            </Campo>
          </div>
          <div className="grid gap-4 sm:grid-cols-[1fr_1fr_1fr_90px_130px]">
            <Campo id="f-complemento" rotulo="Complemento">
              <Input {...texto("complemento")} maxLength={60} />
            </Campo>
            <Campo id="f-bairro" rotulo="Bairro">
              <Input {...texto("bairro")} maxLength={60} />
            </Campo>
            <Campo id="f-municipio" rotulo="Cidade">
              <Input {...texto("municipio")} maxLength={60} />
            </Campo>
            <Campo id="f-uf" rotulo="UF">
              <Input {...texto("uf")} maxLength={2} className="uppercase" />
            </Campo>
            <Campo id="f-codigo_municipio" rotulo="Código IBGE" dica="Vem com o CEP.">
              <Input {...texto("codigo_municipio")} inputMode="numeric" maxLength={7} />
            </Campo>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="f-email" rotulo="E-mail fiscal">
              <Input {...texto("email")} type="email" maxLength={120} />
            </Campo>
            <Campo id="f-telefone" rotulo="Telefone">
              <Input {...texto("telefone")} inputMode="tel" maxLength={20} />
            </Campo>
          </div>
        </Secao>

        <Secao titulo="Nota de serviço (NFS-e)" descricao="Banho, tosa e demais serviços. Emitida por botão no atendimento ou no extrato do mês.">
          <Interruptor
            ligado={f.habilita_nfse}
            onChange={(v) => set("habilita_nfse", v)}
            titulo="Emitir nota de serviço"
            descricao="Liga os botões de NFS-e no atendimento e no extrato."
          />
          {f.habilita_nfse && (
            <>
              <Interruptor
                ligado={nacional}
                onChange={(v) => set("nfse_nacional", v)}
                titulo="Usar o padrão nacional (NFS-e Nacional)"
                descricao="Ligue se a sua prefeitura já migrou para o emissor nacional. Na dúvida, pergunte ao contador."
              />
              <div className="grid gap-4 sm:grid-cols-2">
                {nacional ? (
                  <Campo
                    id="f-codigo_tributacao_nacional_iss"
                    rotulo="Código de tributação nacional do ISS"
                    dica="6 dígitos, da tabela nacional (o contador informa)."
                  >
                    <Input {...texto("codigo_tributacao_nacional_iss")} maxLength={10} />
                  </Campo>
                ) : (
                  <Campo id="f-item_lista_servico" rotulo="Item da lista de serviço (LC 116)" dica="Pet shop costuma usar 05.08.">
                    <Input {...texto("item_lista_servico")} maxLength={10} />
                  </Campo>
                )}
                <Campo id="f-codigo_tributario_municipio" rotulo="Código de tributação do município" dica="Opcional; algumas prefeituras exigem.">
                  <Input {...texto("codigo_tributario_municipio")} maxLength={30} />
                </Campo>
                <Campo id="f-codigo_cnae" rotulo="CNAE" dica="Opcional, 7 dígitos.">
                  <Input {...texto("codigo_cnae")} inputMode="numeric" maxLength={9} />
                </Campo>
                <Campo id="f-aliquota_iss" rotulo="Alíquota do ISS (%)" dica="No Simples Nacional, deixe em branco.">
                  <Input {...texto("aliquota_iss")} inputMode="decimal" maxLength={5} placeholder="Ex.: 2" />
                </Campo>
                {!nacional && (
                  <Campo id="f-natureza_operacao_nfse" rotulo="Natureza da operação">
                    <FormSelect
                      id="f-natureza_operacao_nfse"
                      value={String(f.natureza_operacao_nfse)}
                      onValueChange={(v) => set("natureza_operacao_nfse", v as FormFiscal["natureza_operacao_nfse"])}
                      options={NATUREZAS}
                    />
                  </Campo>
                )}
              </div>
              <Interruptor
                ligado={f.iss_retido}
                onChange={(v) => set("iss_retido", v)}
                titulo="ISS retido pelo tomador"
                descricao="Quase sempre desligado para pessoa física."
              />
              <Campo id="f-discriminacao_padrao" rotulo="Texto padrão da nota" dica="Vai antes da lista de serviços do atendimento.">
                <Textarea
                  id="f-discriminacao_padrao"
                  value={String(f.discriminacao_padrao ?? "")}
                  onChange={(e) => set("discriminacao_padrao", e.target.value)}
                  rows={2}
                  maxLength={500}
                  placeholder="Serviços de banho e tosa em animais domésticos."
                />
              </Campo>
            </>
          )}
        </Secao>

        <Secao titulo="Produtos: cupom fiscal (NFC-e) e NF-e" descricao="Emitidos na tela de Vendas. Cada produto precisa do NCM no estoque.">
          <Interruptor
            ligado={f.habilita_nfce}
            onChange={(v) => set("habilita_nfce", v)}
            titulo="Emitir cupom fiscal (NFC-e)"
            descricao="Venda no balcão para consumidor final."
          />
          <Interruptor
            ligado={f.habilita_nfe}
            onChange={(v) => set("habilita_nfe", v)}
            titulo="Emitir NF-e"
            descricao="Venda para empresa (CNPJ) ou quando o cliente pede nota com endereço."
          />
          {(f.habilita_nfce || f.habilita_nfe) && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="f-cfop_padrao" rotulo="CFOP padrão" dica="5102: venda de mercadoria comprada de terceiros.">
                <Input {...texto("cfop_padrao")} inputMode="numeric" maxLength={4} />
              </Campo>
              <Campo id="f-icms_situacao_padrao" rotulo="Situação do ICMS (CSOSN/CST)" dica="Simples: 102 (sem crédito) ou 500 (ICMS-ST).">
                <Input {...texto("icms_situacao_padrao")} inputMode="numeric" maxLength={3} />
              </Campo>
              <Campo id="f-icms_origem_padrao" rotulo="Origem padrão da mercadoria">
                <FormSelect
                  id="f-icms_origem_padrao"
                  value={String(f.icms_origem_padrao)}
                  onValueChange={(v) => set("icms_origem_padrao", v)}
                  options={ORIGENS}
                />
              </Campo>
              <Campo id="f-pis_cofins_situacao_padrao" rotulo="CST de PIS/COFINS" dica="Simples: 49 (outras saídas) ou 99.">
                <Input {...texto("pis_cofins_situacao_padrao")} inputMode="numeric" maxLength={2} />
              </Campo>
            </div>
          )}
          {f.habilita_nfce && (
            <div className="grid gap-4 sm:grid-cols-[140px_1fr]">
              <Campo id="f-id-csc" rotulo="ID do CSC" dica={dados.csc_configurado ? "Já configurado. Preencha só para trocar." : "Gerado no site da SEFAZ."}>
                <Input id="f-id-csc" value={idCsc} onChange={(e) => setIdCsc(e.target.value)} inputMode="numeric" maxLength={6} />
              </Campo>
              <Campo id="f-csc" rotulo="Código CSC (token do cupom)">
                <Input id="f-csc" value={csc} onChange={(e) => setCsc(e.target.value)} maxLength={36} autoComplete="off" />
              </Campo>
            </div>
          )}
        </Secao>
      </div>

      <div className="flex flex-col gap-6">
        <Secao titulo="Ambiente">
          <FormSelect
            value={f.ambiente}
            onValueChange={(v) => set("ambiente", v as FormFiscal["ambiente"])}
            options={[
              { value: "homologacao", label: "Homologação (teste, sem valor fiscal)" },
              { value: "producao", label: "Produção (notas valendo)" },
            ]}
          />
          {f.ambiente === "producao" ? (
            <p className="rounded-xl bg-warning/15 px-3 py-2 text-xs font-medium text-warning-foreground">
              Em produção as notas têm valor fiscal. Teste em homologação antes.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">Em homologação as notas são de teste e não valem para o fisco.</p>
          )}
        </Secao>

        <Secao titulo="Notas de fornecedores" descricao="NF-e emitidas contra o seu CNPJ chegam sozinhas em Notas fiscais › Entrada.">
          <Interruptor
            ligado={f.recebe_nfe}
            onChange={(v) => set("recebe_nfe", v)}
            titulo="Receber NF-e de compras"
            descricao="Você confere os itens, dá entrada no estoque e lança as contas a pagar."
          />
          {f.recebe_nfe && (
            <p className="text-xs text-muted-foreground">
              {dados.nfe_recebimento_desde
                ? `Buscando notas emitidas desde ${DateTime.fromISO(dados.nfe_recebimento_desde).setLocale("pt-BR").toFormat("dd/LL/yyyy")}.`
                : "Ao salvar, a busca começa pelas notas do mês atual. Precisa do certificado digital."}
            </p>
          )}
        </Secao>

        <Secao titulo="Certificado digital A1" descricao="Arquivo .pfx ou .p12 da empresa, com a senha.">
          {validade && (
            <p className={cn("text-sm", vencendo ? "font-medium text-destructive" : "text-muted-foreground")}>
              Atual vale até {validade.setLocale("pt-BR").toFormat("dd/LL/yyyy")}
              {dados.certificado_cnpj ? ` (CNPJ ${dados.certificado_cnpj})` : ""}.
            </p>
          )}
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border px-3 py-3 text-sm hover:border-primary">
            <FileKey2 size={18} className="text-primary" />
            <span className="truncate">{certificado ? certificado.nome : validade ? "Trocar certificado" : "Escolher arquivo do certificado"}</span>
            <input type="file" accept=".pfx,.p12" className="hidden" onChange={(e) => escolherCertificado(e.target.files?.[0])} />
          </label>
          {certificado && (
            <Campo id="f-senha-cert" rotulo="Senha do certificado">
              <Input id="f-senha-cert" type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="off" />
            </Campo>
          )}
          <p className="text-xs text-muted-foreground">O arquivo e a senha vão direto para a Focus NFe e não ficam guardados no BubblePet.</p>
        </Secao>

        <Secao titulo="Situação na Focus">
          {dados.sincronizado_em ? (
            <p className="text-sm">
              Cadastrado em {DateTime.fromISO(dados.sincronizado_em).setLocale("pt-BR").toFormat("dd/LL/yyyy HH:mm")}.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">Ainda não cadastrado. Preencha e salve.</p>
          )}
          {dados.erro_sincronizacao && (
            <p className="rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive">Último erro: {dados.erro_sincronizacao}</p>
          )}
          <Button size="lg" onClick={salvar} disabled={isPending}>
            {isPending && <Loader2 size={16} className="animate-spin" />} Salvar e enviar para a Focus
          </Button>
        </Secao>
      </div>
    </div>
  );
}
