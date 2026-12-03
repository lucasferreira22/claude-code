import Link from "next/link";
import { resolverSugestao } from "@/lib/actions/gestor-ia";
import { formatDate } from "@/lib/labels";

export type SugestaoView = {
  id: string;
  clientId: string | null;
  clienteNome: string;
  plataforma: string;
  prioridade: "ALTA" | "MEDIA" | "BAIXA";
  categoria: string;
  titulo: string;
  detalhe: string | null;
  status: "PENDENTE" | "FEITA" | "DESCARTADA" | "SUBSTITUIDA";
  resolvidoEm: Date | null;
};

const PRIORIDADE: Record<SugestaoView["prioridade"], { label: string; cls: string }> = {
  ALTA: { label: "Alta", cls: "badge-danger" },
  MEDIA: { label: "Média", cls: "badge-warning" },
  BAIXA: { label: "Baixa", cls: "badge-success" },
};

const PLATAFORMA: Record<string, string> = {
  META: "Meta",
  GOOGLE: "Google",
  GERAL: "Geral",
};

const CATEGORIA: Record<string, string> = {
  CRIATIVO: "🎨 Criativo",
  CAMPANHA: "Campanha",
  TERMOS: "Termos de busca",
  ORCAMENTO: "Orçamento",
  ALERTA: "⚠️ Alerta",
  PARADO: "Parado",
  OUTRO: "Outro",
};

const STATUS: Record<SugestaoView["status"], string> = {
  PENDENTE: "Pendente",
  FEITA: "Feita",
  DESCARTADA: "Descartada",
  SUBSTITUIDA: "Substituída por análise mais nova",
};

// Uma sugestão do gestor IA com as ações Feito / Descartar / Reabrir.
export function SugestaoCard({
  s,
  mostrarCliente = true,
}: {
  s: SugestaoView;
  mostrarCliente?: boolean;
}) {
  const pendente = s.status === "PENDENTE";
  const p = PRIORIDADE[s.prioridade];
  return (
    <li
      className={`rounded-button border border-border-subtle p-4 ${
        pendente ? "" : "opacity-60"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={`badge ${p.cls}`}>{p.label}</span>
            <span className="badge bg-surface-elevated text-text-secondary">
              {PLATAFORMA[s.plataforma] ?? s.plataforma}
            </span>
            <span className="text-text-muted">{CATEGORIA[s.categoria] ?? s.categoria}</span>
            {mostrarCliente &&
              (s.clientId ? (
                <Link
                  href={`/clientes/${s.clientId}`}
                  className="font-medium text-accent-primary hover:underline"
                >
                  {s.clienteNome}
                </Link>
              ) : (
                <span className="font-medium text-text-secondary">{s.clienteNome}</span>
              ))}
          </div>
          <p className="font-medium text-text-primary">{s.titulo}</p>
          {s.detalhe && (
            <p className="whitespace-pre-wrap text-sm text-text-secondary">{s.detalhe}</p>
          )}
          {!pendente && (
            <p className="text-xs text-text-muted">
              {STATUS[s.status]}
              {s.resolvidoEm ? ` em ${formatDate(s.resolvidoEm)}` : ""}
            </p>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          {pendente ? (
            <>
              <form action={resolverSugestao.bind(null, s.id, "FEITA")}>
                <button type="submit" className="btn-secondary text-status-success">
                  Feito
                </button>
              </form>
              <form action={resolverSugestao.bind(null, s.id, "DESCARTADA")}>
                <button type="submit" className="btn-secondary">
                  Descartar
                </button>
              </form>
            </>
          ) : (
            s.status !== "SUBSTITUIDA" && (
              <form action={resolverSugestao.bind(null, s.id, "PENDENTE")}>
                <button type="submit" className="btn-secondary">
                  Reabrir
                </button>
              </form>
            )
          )}
        </div>
      </div>
    </li>
  );
}
