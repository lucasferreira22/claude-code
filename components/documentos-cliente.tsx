import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { waLink } from "@/lib/whatsapp";
import { formatDateTime } from "@/lib/labels";
import { ROTULO_DOCUMENTO, TIPOS_DOCUMENTO, carregarPerfil, linkPastaDrive } from "@/lib/documentos";
import {
  criarBriefingAction,
  excluirBriefingAction,
  pedirDocumentoAction,
  salvarPastaClienteAction,
} from "@/lib/actions/documentos";
import { CopiarTexto } from "@/components/copiar-texto";
import { ListaDocumentos } from "@/components/documentos-ui";

const MSG_OK: Record<string, string> = {
  pedido: "Pedido registrado. A próxima rodada da tarefa agendada gera o documento.",
  briefing: "Link do briefing criado. Envie para o cliente.",
  pasta: "Pasta do Drive salva.",
  briefingExcluido: "Link do briefing excluído.",
};

function baseUrl() {
  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function DocumentosCliente({
  cliente,
  ok,
  erro,
}: {
  cliente: { id: string; nomeRazaoSocial: string; pastaDriveId: string | null; whatsapp: string | null };
  ok?: string;
  erro?: string;
}) {
  const [docs, briefings, perfil] = await Promise.all([
    prisma.documento.findMany({
      where: { clientId: cliente.id, status: { not: "CANCELADO" } },
      orderBy: { criadoEm: "desc" },
      take: 20,
    }),
    prisma.briefing.findMany({
      where: { clientId: cliente.id },
      orderBy: { criadoEm: "desc" },
      take: 5,
      select: { id: true, token: true, status: true, criadoEm: true, respondidoEm: true, modeloVersao: true },
    }),
    carregarPerfil(),
  ]);
  const voltar = `/clientes/${cliente.id}#documentos`;
  const aberto = briefings.find((b) => b.status === "ENVIADO");
  const linkBriefing = aberto ? `${baseUrl()}/b/${aberto.token}` : null;
  const zap = linkBriefing
    ? waLink(
        cliente.whatsapp,
        `Olá! Para começarmos bem o trabalho de tráfego, preciso de algumas informações sobre o seu negócio. Leva uns 15 minutos: ${linkBriefing}`
      )
    : null;

  return (
    <section id="documentos" className="card space-y-5 p-6">
      <div>
        <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Documentos</h2>
        <p className="mt-1 text-xs text-text-muted">
          Gerados pela tarefa agendada seguindo a versão atual das skills do Playbook, com a marca da agência, e salvos na
          pasta do cliente no Drive.
        </p>
      </div>
      {ok && MSG_OK[ok] && <p className="text-sm text-status-success">{MSG_OK[ok]}</p>}
      {erro && <p className="text-sm text-status-error">{erro}</p>}
      {!perfil && (
        <p className="text-sm text-status-warning">
          Falta o <a href="/perfil-agencia" className="underline">perfil da agência</a> (logo, cores, contatos).
        </p>
      )}

      {/* Pasta do Drive */}
      <form action={salvarPastaClienteAction.bind(null, cliente.id)} className="space-y-1">
        <label htmlFor="pasta" className="label">
          Pasta no Google Drive
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id="pasta"
            name="pasta"
            defaultValue={cliente.pastaDriveId ? linkPastaDrive(cliente.pastaDriveId) : ""}
            placeholder="Cole o link da pasta (opcional)"
            className="input min-w-0 flex-1"
          />
          <button type="submit" className="btn-secondary">
            Salvar
          </button>
          {cliente.pastaDriveId && (
            <a href={linkPastaDrive(cliente.pastaDriveId)} target="_blank" rel="noreferrer" className="text-sm text-accent-primary hover:underline">
              Abrir
            </a>
          )}
        </div>
        {!cliente.pastaDriveId && (
          <p className="text-xs text-text-muted">
            Vazio: na primeira geração a pasta com o nome do cliente é localizada (ou criada) dentro da pasta Clientes.
          </p>
        )}
      </form>

      {/* Briefing online */}
      <div className="space-y-2 border-t border-border pt-4">
        <h3 className="text-sm font-semibold text-text-primary">Briefing do cliente</h3>
        {aberto && linkBriefing ? (
          <div className="space-y-2">
            <p className="text-xs text-text-muted">
              Link criado em {formatDateTime(aberto.criadoEm)}, aguardando resposta. Quando o cliente responder, o ticket e
              a margem entram no cadastro (se estiverem vazios) e o resumo em PDF é pedido automaticamente.
            </p>
            <CopiarTexto texto={linkBriefing} />
            <div className="flex flex-wrap gap-3 text-sm">
              {zap && (
                <a href={zap} target="_blank" rel="noreferrer" className="btn-whatsapp">
                  Enviar no WhatsApp
                </a>
              )}
              <form action={excluirBriefingAction.bind(null, aberto.id, cliente.id)}>
                <button className="text-xs text-text-muted hover:text-status-error hover:underline">Excluir link</button>
              </form>
            </div>
          </div>
        ) : (
          <form action={criarBriefingAction.bind(null, cliente.id)}>
            <button type="submit" className="btn-secondary">
              Criar link do briefing
            </button>
          </form>
        )}
        {briefings.filter((b) => b.status === "RESPONDIDO").length > 0 && (
          <ul className="space-y-1 text-sm">
            {briefings
              .filter((b) => b.status === "RESPONDIDO")
              .map((b) => (
                <li key={b.id}>
                  <a href={`/clientes/${cliente.id}/briefing/${b.id}`} className="text-accent-primary hover:underline">
                    Respostas de {formatDateTime(b.respondidoEm)}
                  </a>
                </li>
              ))}
          </ul>
        )}
      </div>

      {/* Pedir documento */}
      <form action={pedirDocumentoAction.bind(null, cliente.id)} className="space-y-2 border-t border-border pt-4">
        <h3 className="text-sm font-semibold text-text-primary">Pedir documento</h3>
        <div className="flex flex-wrap gap-2">
          <label htmlFor="tipo" className="sr-only">
            Tipo
          </label>
          <select id="tipo" name="tipo" className="input min-w-0 flex-1 sm:max-w-xs" defaultValue="PLANO_MIDIA">
            {TIPOS_DOCUMENTO.map((t) => (
              <option key={t} value={t}>
                {ROTULO_DOCUMENTO[t]}
              </option>
            ))}
          </select>
          <button type="submit" className="btn-primary">
            Pedir
          </button>
        </div>
        <label htmlFor="observacoes" className="sr-only">
          Observações
        </label>
        <textarea
          id="observacoes"
          name="observacoes"
          rows={2}
          maxLength={2000}
          placeholder="Observações (opcional): mês da apresentação, valor da proposta, verba disponível, formato…"
          className="input w-full"
        />
      </form>

      <div className="border-t border-border pt-4">
        <ListaDocumentos docs={docs} voltar={voltar} />
      </div>
    </section>
  );
}
