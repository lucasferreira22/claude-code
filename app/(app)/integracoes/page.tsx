import { headers } from "next/headers";
import {
  podeAlterarCampanhas,
  podeEscreverClientes,
  statusConexao,
} from "@/lib/nobreakads-oauth";
import { redirectUriDe } from "@/lib/nobreakads-redirect";
import { desconectarNobreakAds, revogarConexaoClaude } from "@/lib/actions/integracoes";
import { CopiarTexto } from "@/components/copiar-texto";
import { prisma } from "@/lib/prisma";
import { NobreakAdsTeste } from "@/components/nobreakads-teste";
import { formatDateTime } from "@/lib/labels";

export default async function IntegracoesPage({
  searchParams,
}: {
  searchParams: { ok?: string; erro?: string };
}) {
  const status = await statusConexao();
  const podeEscrever = await podeEscreverClientes();
  const campanhas = await podeAlterarCampanhas();

  // URL de retorno (redirect_uri) deste ambiente — é o que o suporte pede.
  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  const callback = redirectUriDe(`${proto}://${host}`);
  const urlConector = `${proto}://${host}/api/mcp`;

  // Conexões ativas do Claude (conector do CRM). Cada autorização é uma linha;
  // a renovação do acesso acontece na mesma linha.
  const conexoes = await prisma.oAuthToken.findMany({
    where: {
      revogadoEm: null,
      OR: [{ refreshExpiraEm: { gt: new Date() } }, { accessExpiraEm: { gt: new Date() } }],
    },
    orderBy: { criadoEm: "desc" },
    select: {
      id: true,
      criadoEm: true,
      ultimoUsoEm: true,
      app: { select: { nome: true } },
      user: { select: { nome: true } },
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Integrações</h1>
        <p className="text-sm text-text-secondary">
          Conexões do CRM com outras plataformas.
        </p>
      </div>

      {searchParams.ok && (
        <div className="card border-status-success p-4 text-sm text-status-success">
          NoBreakAds conectado com sucesso.
        </div>
      )}
      {searchParams.erro && (
        <div className="card border-status-error p-4 text-sm text-status-error">
          {searchParams.erro}
        </div>
      )}

      <section className="card space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">
              NoBreakAds{" "}
              {status.conectado ? (
                <span className="badge badge-success align-middle">Conectado</span>
              ) : (
                <span className="badge badge-warning align-middle">Desconectado</span>
              )}
            </h2>
            <p className="text-sm text-text-secondary">
              Cadastra clientes recorrentes lá e desativa/reativa quando o cliente
              entra ou sai da etapa de pausa no funil.
            </p>
            {status.conectado && status.conectadoEm && (
              <p className="mt-1 text-xs text-text-muted">
                Conectado em {formatDateTime(status.conectadoEm)}. O acesso é
                renovado automaticamente.
                {status.escopo && <> Permissões: {status.escopo}.</>}
              </p>
            )}
            {status.conectado && status.via === "oauth" && !podeEscrever && (
              <p className="mt-1 text-xs text-status-warning">
                Conexão só de leitura: o cadastro e a pausa automáticos de clientes
                estão desligados. Clique em Reconectar e aprove a escrita em
                clientes.
              </p>
            )}
            {status.conectado && status.via === "oauth" && campanhas === true && (
              <p className="mt-1 text-xs text-status-success">
                Alterar campanhas (botão Aplicar do Gestor IA): liberado.
              </p>
            )}
            {status.conectado && status.via === "oauth" && campanhas !== true && (
              <p className="mt-1 text-xs text-status-warning">
                Alterar campanhas (botão Aplicar do Gestor IA):{" "}
                {campanhas === false ? "não liberado" : "não confirmado"}. Clique em
                Reconectar: o CRM pede a permissão de campanhas e você aprova na
                tela do NoBreakAds.
                {status.faltando?.length ? <> Permissão que falta: {status.faltando.join(", ")}.</> : null}
              </p>
            )}
            {status.conectado && status.disponiveis?.length ? (
              <p className="mt-1 text-xs text-text-muted">
                Permissões que o NoBreakAds oferece: {status.disponiveis.join(", ")}.
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {status.via === "oauth" && (
              <a href="/api/nobreakads/connect" className="btn-primary">
                {status.conectado ? "Reconectar" : "Conectar à NoBreakAds"}
              </a>
            )}
            {status.conectado && status.via === "oauth" && (
              <form action={desconectarNobreakAds}>
                <button type="submit" className="btn-secondary text-status-error">
                  Desconectar
                </button>
              </form>
            )}
          </div>
        </div>

        {status.conectado && <NobreakAdsTeste />}

        <div className="border-t border-border-subtle pt-4">
          <p className="text-xs uppercase tracking-wide text-text-muted">
            URL de retorno (callback / redirect_uri)
          </p>
          <code className="mt-1 block break-all text-sm text-text-primary">
            {callback}
          </code>
        </div>
      </section>
      <section className="card space-y-4 p-6">
        <div>
          <h2 className="text-lg font-semibold">
            Claude{" "}
            {conexoes.length ? (
              <span className="badge badge-success align-middle">
                {conexoes.length} {conexoes.length === 1 ? "conexão" : "conexões"}
              </span>
            ) : (
              <span className="badge badge-warning align-middle">Não conectado</span>
            )}
          </h2>
          <p className="text-sm text-text-secondary">
            Conecte o CRM ao Claude para perguntar e pedir qualquer coisa do CRM no
            chat: consultar clientes e financeiro, cadastrar, mover no funil, dar
            baixa em pagamentos, resolver sugestões do Gestor IA etc.
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-xs uppercase tracking-wide text-text-muted">URL do conector</p>
          <CopiarTexto texto={urlConector} />
          <ol className="list-decimal space-y-1 pl-5 text-sm text-text-secondary">
            <li>
              No Claude, abra Configurações → Conectores → Adicionar conector
              personalizado.
            </li>
            <li>Dê um nome (ex.: CRM Focus Digital) e cole a URL acima.</li>
            <li>
              Clique em Conectar: o CRM abre, você entra com seu login e clica em
              Permitir.
            </li>
          </ol>
          <p className="text-xs text-text-muted">
            O Claude age em seu nome. Exclusões e alterações em campanhas sempre pedem
            sua confirmação no chat antes.
          </p>
        </div>

        {conexoes.length > 0 && (
          <div className="border-t border-border-subtle pt-4">
            <p className="mb-2 text-xs uppercase tracking-wide text-text-muted">
              Conexões ativas
            </p>
            <ul className="divide-y divide-border-subtle">
              {conexoes.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <div className="text-sm">
                    <p className="font-medium text-text-primary">
                      {c.app.nome} · {c.user.nome}
                    </p>
                    <p className="text-xs text-text-muted">
                      Conectado em {formatDateTime(c.criadoEm)}
                      {c.ultimoUsoEm ? ` · último uso ${formatDateTime(c.ultimoUsoEm)}` : " · ainda não usado"}
                    </p>
                  </div>
                  <form action={revogarConexaoClaude}>
                    <input type="hidden" name="id" value={c.id} />
                    <button type="submit" className="btn-secondary text-status-error">
                      Desconectar
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
