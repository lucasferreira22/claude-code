import Link from "next/link";
import { resolverSugestao } from "@/lib/actions/gestor-ia";
import { formatDate, formatDateTime } from "@/lib/labels";
import { acaoSchema, descreverAcao, linkConversaClaude } from "@/lib/gestor-ia";
import { AplicarAcao } from "@/components/aplicar-acao";
import { NotaSugestao } from "@/components/nota-sugestao";
import { excluirNota } from "@/lib/actions/gestor-ia";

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
  acao?: unknown;
  execucao?: unknown;
  aplicadaEm?: Date | null;
  auditoriaId?: string | null;
  intervencao?: { veredito: string | null; status: string; d3: unknown } | null;
  client?: { nobreakAdsClientId: string | null } | null;
  notas?: {
    id: string;
    texto: string;
    geral: boolean;
    criadoEm: Date;
    autor: { nome: string } | null;
  }[];
};

type ExecucaoView = { etapa?: string; resumo?: string; erro?: string; em?: string };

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
  const acao = acaoSchema.safeParse(s.acao);
  const exec = (s.execucao ?? null) as ExecucaoView | null;
  // Última tentativa que não deu certo (fica visível até a próxima).
  const falhaAnterior =
    pendente && exec && (exec.etapa === "FALHOU" || exec.etapa === "INCERTA") ? exec : null;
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
          {s.intervencao && (
            <Link href="/gestor-ia/resultados" className="text-xs text-text-secondary underline">
              {s.intervencao.veredito
                ? `Resultado (7 dias): ${({ MELHOROU: "melhorou ▲", PIOROU: "piorou ▼", ESTAVEL: "estável", INCONCLUSIVO: "inconclusivo" } as Record<string, string>)[s.intervencao.veredito] ?? s.intervencao.veredito}`
                : s.intervencao.d3
                  ? `Leitura de 3 dias: ${({ MELHOROU: "melhorou ▲", PIOROU: "piorou ▼", ESTAVEL: "estável", INCONCLUSIVO: "inconclusivo" } as Record<string, string>)[(s.intervencao.d3 as { veredito?: string }).veredito ?? ""] ?? "lida"} (D+7 pendente)`
                  : "Resultado: aguardando a janela de 3 dias"}
            </Link>
          )}
          {s.auditoriaId && (
            <Link href={`/gestor-ia/auditorias/${s.auditoriaId}`} className="text-xs text-accent-primary underline">
              Ver a auditoria
            </Link>
          )}
          {!pendente && (
            <p className="text-xs text-text-muted">
              {s.aplicadaEm
                ? `Aplicada pelo CRM em ${formatDateTime(s.aplicadaEm)}${exec?.resumo ? ` — ${exec.resumo}` : ""}`
                : `${STATUS[s.status]}${s.resolvidoEm ? ` em ${formatDate(s.resolvidoEm)}` : ""}`}
            </p>
          )}
          {falhaAnterior && (
            <p className="text-xs text-status-error">
              Última tentativa de aplicar{falhaAnterior.em ? ` (${formatDateTime(falhaAnterior.em)})` : ""}:{" "}
              {falhaAnterior.erro ?? "não concluída"}
            </p>
          )}
          {s.notas && s.notas.length > 0 && (
            <ul className="space-y-1 pt-1">
              {s.notas.map((n) => (
                <li
                  key={n.id}
                  className="flex items-start gap-2 rounded-button bg-surface-elevated px-3 py-2 text-sm"
                >
                  <span aria-hidden>📝</span>
                  <div className="min-w-0 flex-1">
                    <p className="whitespace-pre-wrap text-text-primary">{n.texto}</p>
                    <p className="text-xs text-text-muted">
                      {n.autor?.nome ?? "—"} · {formatDateTime(n.criadoEm)} ·{" "}
                      {n.geral ? "vale para todos os clientes" : "só este cliente"}
                    </p>
                  </div>
                  <form action={excluirNota.bind(null, n.id)}>
                    <button
                      type="submit"
                      className="text-xs text-text-muted hover:text-status-error"
                      title="Excluir nota"
                    >
                      Excluir
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-start gap-x-4 gap-y-2 pt-1">
            <a
              href={linkConversaClaude(s)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-medium text-accent-primary hover:underline"
              title="Abre o Claude numa conversa nova com esta sugestão (usa o seu conector do NoBreakAds)"
            >
              💬 Conversar no Claude
            </a>
            <NotaSugestao sugestaoId={s.id} clienteNome={s.clienteNome} />
          </div>
          {pendente && acao.success && (
            <div className="pt-2">
              {/* key: o estado do botão não pode passar para outro card quando a lista muda */}
              <AplicarAcao key={s.id} id={s.id} descricao={descreverAcao(acao.data)} />
            </div>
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
            // Aplicada pelo CRM não reabre: a alteração já está na conta.
            s.status !== "SUBSTITUIDA" && !s.aplicadaEm && (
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
