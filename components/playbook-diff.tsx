import { compactarDiff, diffLinhas } from "@/lib/playbook";

// Diferença linha a linha (verde = entra, vermelho = sai).
export function PlaybookDiff({ antes, depois }: { antes: string; depois: string }) {
  const linhas = compactarDiff(diffLinhas(antes, depois));
  if (!linhas.some((l) => l.t === "+" || l.t === "-"))
    return <p className="text-sm text-text-muted">Sem diferença no texto.</p>;
  return (
    <div className="max-h-[32rem] overflow-auto rounded-button border border-border-subtle bg-surface-elevated text-xs">
      <pre className="min-w-full font-mono leading-5">
        {linhas.map((l, i) => (
          <div
            key={i}
            className={
              l.t === "+"
                ? "bg-status-success-subtle px-2 text-status-success"
                : l.t === "-"
                  ? "bg-status-error-subtle px-2 text-status-error line-through decoration-status-error/40"
                  : l.t === "…"
                    ? "px-2 italic text-text-muted"
                    : "px-2 text-text-secondary"
            }
          >
            <span className="mr-2 select-none opacity-60">{l.t === "…" ? "⋯" : l.t}</span>
            <span className="whitespace-pre-wrap break-words">{l.l || " "}</span>
          </div>
        ))}
      </pre>
    </div>
  );
}

export const TIPO_LABEL: Record<string, string> = {
  SKILL: "Skill",
  REGRA: "Regra",
  HABILIDADE: "Habilidade",
  ROTINA: "Rotina",
  FLUXO: "Fluxo",
  AGENTE: "Agente",
  REFERENCIA: "Referência",
};

export const CATEGORIA_LABEL: Record<string, string> = {
  auditoria: "Auditoria",
  monitor: "Monitoramento",
  planejamento: "Planejamento",
  criativos: "Criativos e copy",
  cliente: "Documentos do cliente",
  agencia: "Agência",
  motor: "Motor de documentos",
  regras: "Regras",
  trafego: "Tráfego",
  atendimento: "Atendimento",
  gestao: "Gestão",
  conteudo: "Conteúdo",
  relacionamento: "Cliente e relacionamento",
  equipe: "Equipe de agentes",
};
