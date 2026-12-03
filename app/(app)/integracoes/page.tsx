import { headers } from "next/headers";
import {
  podeAlterarCampanhas,
  podeEscreverClientes,
  statusConexao,
} from "@/lib/nobreakads-oauth";
import { redirectUriDe } from "@/lib/nobreakads-redirect";
import { desconectarNobreakAds } from "@/lib/actions/integracoes";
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
    </div>
  );
}
