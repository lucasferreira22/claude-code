import type { PedidoCriativo } from "@prisma/client";
import { formatDateTime } from "@/lib/labels";
import { ROTULO_FORMATO, ROTULO_ORIGEM, ROTULO_STATUS_CRIATIVO, type FormatoCriativo } from "@/lib/criativos";
import { cancelarCriativoAction, decidirCriativoAction, refazerCriativoAction } from "@/lib/actions/criativos";

type Entrega = {
  id: string;
  tipo: "imagem" | "video";
  nome: string;
  url: string;
  driveId?: string;
  formato?: string;
  gancho?: string;
  texto?: string;
  titulo?: string;
  aprovada?: boolean | null;
};
type Evento = { em: string; acao: string; nota?: string | null; por?: string | null };
export type PedidoLinha = PedidoCriativo & { client?: { id: string; nomeRazaoSocial: string } };

const cls: Record<string, string> = {
  PARA_APROVAR: "badge-warning",
  AJUSTE: "badge-warning",
  APROVADO: "badge-success",
  PUBLICADO: "badge-success",
  ERRO: "badge-danger",
  REPROVADO: "badge-danger",
};

function Miniatura({ e }: { e: Entrega }) {
  // Miniatura do Drive (aparece para quem está logado na conta Google da agência).
  const thumb = e.driveId ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(e.driveId)}&sz=w480` : null;
  return (
    <a href={e.url} target="_blank" rel="noreferrer" className="group block overflow-hidden rounded-lg border border-border bg-surface-elevated">
      <div className="relative flex aspect-[4/5] items-center justify-center bg-black/5">
        {thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumb} alt={e.nome} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover transition group-hover:opacity-90" />
        ) : (
          <span className="text-xs text-text-muted">{e.tipo === "video" ? "Vídeo" : "Imagem"}</span>
        )}
        {e.tipo === "video" && (
          <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">VÍDEO</span>
        )}
        {e.formato && <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">{e.formato}</span>}
      </div>
      <div className="space-y-0.5 p-2 text-xs">
        <p className="truncate font-medium text-text-primary">{e.nome}</p>
        {e.gancho && <p className="line-clamp-2 text-text-secondary">Gancho: {e.gancho}</p>}
      </div>
    </a>
  );
}

export function CardCriativo({ p, voltar, mostrarCliente = false }: { p: PedidoLinha; voltar: string; mostrarCliente?: boolean }) {
  const entregas = (Array.isArray(p.entregas) ? p.entregas : []) as unknown as Entrega[];
  const historico = (Array.isArray(p.historico) ? p.historico : []) as unknown as Evento[];
  const notas = historico.filter((h) => h.nota && ["AJUSTE", "REPROVADO", "APROVADO"].includes(h.acao));
  const pub = (p.publicacao ?? null) as { pendente?: boolean; modo?: string; anuncios?: { id: string; nome?: string }[]; erro?: string } | null;
  return (
    <article className="space-y-3 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className={`badge ${cls[p.status] ?? ""}`}>{ROTULO_STATUS_CRIATIVO[p.status]}</span>
        <span className="font-medium text-text-primary">
          {ROTULO_FORMATO[p.formato as FormatoCriativo] ?? p.formato} · {p.quantidade} variação(ões)
        </span>
        {mostrarCliente && p.client && (
          <a href={`/clientes/${p.client.id}#criativos`} className="text-accent-primary hover:underline">
            {p.client.nomeRazaoSocial}
          </a>
        )}
        <span className="text-xs text-text-muted">
          {ROTULO_ORIGEM[p.origem] ?? p.origem} em {formatDateTime(p.criadoEm)}
          {p.creditos ? ` · ${p.creditos} crédito(s)` : ""}
        </span>
      </div>
      {(p.objetivo || p.observacoes) && (
        <p className="whitespace-pre-line text-xs text-text-secondary">
          {p.objetivo ? `Objetivo: ${p.objetivo}\n` : ""}
          {p.observacoes}
        </p>
      )}
      {p.conceito && (
        <details className="text-sm" open={p.status === "PARA_APROVAR"}>
          <summary className="cursor-pointer font-medium text-text-primary">Conceito do agente</summary>
          <p className="mt-1 whitespace-pre-line text-text-secondary">{p.conceito}</p>
        </details>
      )}
      {entregas.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {entregas.map((e) => (
            <div key={e.id} className={e.aprovada === false ? "opacity-40" : ""}>
              <Miniatura e={e} />
            </div>
          ))}
        </div>
      )}
      {p.status === "PARA_APROVAR" && (
        <form action={decidirCriativoAction.bind(null, p.id, voltar)} className="space-y-3 rounded-lg bg-surface-elevated p-3 text-sm">
          {entregas.length > 1 && (
            <fieldset className="flex flex-wrap gap-3">
              <legend className="mb-1 text-xs text-text-muted">Peças para aprovar</legend>
              {entregas.map((e) => (
                <label key={e.id} className="flex items-center gap-1.5">
                  <input type="checkbox" name="aprovadas" value={e.id} defaultChecked /> {e.nome}
                </label>
              ))}
            </fieldset>
          )}
          <div>
            <label htmlFor={`nota-${p.id}`} className="label">
              Sua nota (o agente aprende com ela; obrigatória para pedir ajuste)
            </label>
            <textarea id={`nota-${p.id}`} name="nota" rows={2} maxLength={2000} className="input w-full" placeholder="Ex.: gancho 2 está ótimo; legenda maior; testar fundo claro" />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <label htmlFor={`alvo-${p.id}`} className="label">
                Conjunto onde subir (id ou nome)
              </label>
              <input id={`alvo-${p.id}`} name="conjuntoAlvo" defaultValue={p.conjuntoAlvo ?? ""} className="input w-full" placeholder="Vazio: o agente usa o conjunto do anúncio cansado ou só envia à biblioteca" />
            </div>
            <label className="flex items-center gap-2 self-end pb-2">
              <input type="checkbox" name="publicar" value="1" defaultChecked /> Subir no NoBreakAds como PAUSADO
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" name="acao" value="APROVAR" className="btn-primary">
              Aprovar
            </button>
            <button type="submit" name="acao" value="AJUSTE" className="btn-secondary">
              Pedir ajuste
            </button>
            <button type="submit" name="acao" value="REPROVAR" className="btn-secondary">
              Reprovar
            </button>
          </div>
        </form>
      )}
      {pub && p.status === "APROVADO" && pub.pendente && <p className="text-xs text-text-muted">Aprovado: o agente sobe pausado na próxima rodada.</p>}
      {pub?.anuncios && pub.anuncios.length > 0 && (
        <p className="text-xs text-status-success">
          No NoBreakAds, pausado(s): {pub.anuncios.map((a) => a.nome ?? a.id).join(", ")}
        </p>
      )}
      {pub?.erro && <p className="text-xs text-status-error">Não subiu: {pub.erro}</p>}
      {p.erro && p.status !== "PUBLICADO" && !pub?.erro && <p className="text-xs text-status-error">Último erro: {p.erro}</p>}
      {notas.length > 0 && (
        <ul className="space-y-1 text-xs text-text-muted">
          {notas.map((h, i) => (
            <li key={i}>
              {formatDateTime(new Date(h.em))} · {ROTULO_STATUS_CRIATIVO[h.acao as keyof typeof ROTULO_STATUS_CRIATIVO] ?? h.acao}: “{h.nota}”
            </li>
          ))}
        </ul>
      )}
      {["PEDIDO", "AJUSTE", "ERRO"].includes(p.status) && (
        <div className="flex gap-3 text-xs">
          {p.status === "ERRO" && (
            <form action={refazerCriativoAction.bind(null, p.id, voltar)}>
              <button className="text-accent-primary hover:underline">Tentar de novo</button>
            </form>
          )}
          <form action={cancelarCriativoAction.bind(null, p.id, voltar)}>
            <button className="text-text-muted hover:text-status-error hover:underline">Cancelar pedido</button>
          </form>
        </div>
      )}
    </article>
  );
}
