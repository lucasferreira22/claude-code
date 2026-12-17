import type { StatusDocumento, TipoDocumento } from "@prisma/client";
import { formatDateTime } from "@/lib/labels";
import { ROTULO_DOCUMENTO, ROTULO_STATUS_DOC } from "@/lib/documentos";
import { cancelarDocumentoAction, refazerDocumentoAction, removerDocumentoAction } from "@/lib/actions/documentos";
import { RemoverDocumento } from "@/components/remover-documento";

type Arquivo = { nome: string; formato: string; url: string };
export type DocLinha = {
  id: string;
  tipo: TipoDocumento;
  status: StatusDocumento;
  titulo: string | null;
  arquivos: unknown;
  resumo: string | null;
  observacoes: string | null;
  erro: string | null;
  skillVersao: number | null;
  criadoEm: Date;
  geradoEm: Date | null;
  client?: { id: string; nomeRazaoSocial: string };
};

export function StatusDoc({ status }: { status: StatusDocumento }) {
  const cls =
    status === "PRONTO" ? "badge-success" : status === "ERRO" ? "badge-danger" : status === "CANCELADO" ? "" : "badge-warning";
  return <span className={`badge ${cls}`}>{ROTULO_STATUS_DOC[status]}</span>;
}

function arquivosDe(v: unknown): Arquivo[] {
  return Array.isArray(v) ? (v as Arquivo[]).filter((a) => a && typeof a.url === "string") : [];
}

export function ListaDocumentos({ docs, voltar, mostrarCliente = false }: { docs: DocLinha[]; voltar: string; mostrarCliente?: boolean }) {
  if (docs.length === 0) return <p className="text-sm text-text-muted">Nenhum documento ainda.</p>;
  return (
    <ul className="divide-y divide-border">
      {docs.map((d) => (
        <li key={d.id} className="space-y-1 py-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <StatusDoc status={d.status} />
            <span className="font-medium text-text-primary">{d.titulo ?? ROTULO_DOCUMENTO[d.tipo]}</span>
            {mostrarCliente && d.client && (
              <a href={`/clientes/${d.client.id}#documentos`} className="text-accent-primary hover:underline">
                {d.client.nomeRazaoSocial}
              </a>
            )}
            <span className="text-xs text-text-muted">
              {d.geradoEm ? `gerado em ${formatDateTime(d.geradoEm)}` : `pedido em ${formatDateTime(d.criadoEm)}`}
              {d.skillVersao ? ` · skill v${d.skillVersao}` : ""}
            </span>
          </div>
          {arquivosDe(d.arquivos).length > 0 && (
            <div className="flex flex-wrap gap-2">
              {arquivosDe(d.arquivos).map((a) => (
                <a key={a.url} href={a.url} target="_blank" rel="noreferrer" className="btn-secondary px-2 py-1 text-xs">
                  {a.nome} ({a.formato.toUpperCase()})
                </a>
              ))}
            </div>
          )}
          {d.resumo && <p className="whitespace-pre-line text-xs text-text-secondary">{d.resumo}</p>}
          {d.observacoes && d.status !== "PRONTO" && (
            <p className="whitespace-pre-line text-xs text-text-muted">Pedido: {d.observacoes}</p>
          )}
          {d.erro && d.status !== "PRONTO" && <p className="text-xs text-status-error">Último erro: {d.erro}</p>}
          {d.status === "PRONTO" && (
            <div className="flex gap-3 text-xs">
              <RemoverDocumento
                action={removerDocumentoAction.bind(null, d.id, voltar)}
                titulo={d.titulo ?? ROTULO_DOCUMENTO[d.tipo]}
              />
            </div>
          )}
          {(d.status === "PEDIDO" || d.status === "ERRO") && (
            <div className="flex gap-3 text-xs">
              {d.status === "ERRO" && (
                <form action={refazerDocumentoAction.bind(null, d.id, voltar)}>
                  <button className="text-accent-primary hover:underline">Tentar de novo</button>
                </form>
              )}
              <form action={cancelarDocumentoAction.bind(null, d.id, voltar)}>
                <button className="text-text-muted hover:text-status-error hover:underline">Cancelar pedido</button>
              </form>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
