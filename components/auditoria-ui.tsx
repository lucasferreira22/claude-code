import { faixaDe } from "@/lib/auditoria";

// Selo da faixa: sempre com texto (cor nunca sozinha).
export function FaixaBadge({ nota }: { nota: number | null }) {
  const f = faixaDe(nota);
  if (!f) return <span className="badge">Sem nota</span>;
  const cls = f === "Saudável" ? "badge-success" : f === "Atenção" ? "badge-warning" : "badge-danger";
  const icone = f === "Saudável" ? "●" : f === "Atenção" ? "▲" : "■";
  return (
    <span className={cls}>
      <span aria-hidden className="mr-1">{icone}</span>
      {f}
    </span>
  );
}

// Barra fina 0–100 (magnitude, uma cor só); o número fica em texto.
export function BarraNota({ valor, rotulo }: { valor: number | null; rotulo: string }) {
  return (
    <div className="flex items-center gap-3" title={valor == null ? `${rotulo}: sem nota` : `${rotulo}: ${valor.toLocaleString("pt-BR")} de 100`}>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-elevated" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={valor ?? undefined} aria-label={rotulo}>
        {valor != null && (
          <div className="h-full rounded-full bg-text-secondary" style={{ width: `${Math.max(Math.min(valor, 100), 2)}%` }} />
        )}
      </div>
      <span className="w-12 text-right text-sm tabular-nums text-text-primary">{valor == null ? "—" : valor.toLocaleString("pt-BR")}</span>
    </div>
  );
}

// Variação contra a auditoria anterior.
export function Delta({ atual, anterior }: { atual: number | null; anterior: number | null | undefined }) {
  if (atual == null || anterior == null) return null;
  const d = Math.round((atual - anterior) * 10) / 10;
  if (d === 0) return <span className="text-xs text-text-muted">= anterior</span>;
  return (
    <span className={`text-xs tabular-nums ${d > 0 ? "text-status-success" : "text-status-error"}`}>
      {d > 0 ? "▲ +" : "▼ "}
      {d.toLocaleString("pt-BR")} vs anterior
    </span>
  );
}
