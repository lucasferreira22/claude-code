import { prisma } from "@/lib/prisma";
import { orcamentoCriativos } from "@/lib/criativos";
import { carregarPerfil } from "@/lib/documentos";
import { salvarConfigCriativosAction } from "@/lib/actions/criativos";
import { CardCriativo } from "@/components/criativos-ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Criativos" };

const MSG_CRIATIVOS: Record<string, string> = {
  pedido: "Pedido registrado. O agente Criativos pega na próxima rodada.",
  APROVADO: "Aprovado. O agente sobe pausado na próxima rodada (se você marcou).",
  AJUSTE: "Ajuste pedido. O agente refaz levando a sua nota em conta.",
  REPROVADO: "Reprovado. A nota fica para o agente aprender.",
  config: "Configuração salva.",
};

export default async function CriativosPage({ searchParams }: { searchParams: { criOk?: string; criErro?: string } }) {
  const inc = { client: { select: { id: true, nomeRazaoSocial: true } } };
  const [aprovar, fila, recentes, orc, perfil] = await Promise.all([
    prisma.pedidoCriativo.findMany({ where: { status: "PARA_APROVAR" }, orderBy: { entregueEm: "asc" }, include: inc }),
    prisma.pedidoCriativo.findMany({ where: { status: { in: ["PEDIDO", "GERANDO", "AJUSTE", "ERRO", "APROVADO"] } }, orderBy: { criadoEm: "asc" }, include: inc }),
    prisma.pedidoCriativo.findMany({ where: { status: { in: ["PUBLICADO", "REPROVADO"] } }, orderBy: { resolvidoEm: "desc" }, take: 20, include: inc }),
    orcamentoCriativos(),
    carregarPerfil(),
  ]);
  const voltar = "/gestor-ia/criativos";
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Criativos</h1>
        <p className="text-sm text-text-secondary">
          O agente Criativos cria imagens (Kairogen) e vídeos (HyperFrames, a partir dos takes na pasta do cliente no
          Drive) seguindo as skills de criação do Playbook e as suas notas. Você aprova, pede ajuste ou reprova; aprovado,
          ele sobe o anúncio PAUSADO no NoBreakAds.
        </p>
      </div>
      {searchParams.criOk && MSG_CRIATIVOS[searchParams.criOk] && <p className="card p-3 text-sm text-status-success">{MSG_CRIATIVOS[searchParams.criOk]}</p>}
      {searchParams.criErro && <p className="card p-3 text-sm text-status-error">{searchParams.criErro}</p>}

      <section className="card flex flex-wrap items-end justify-between gap-4 p-4 text-sm">
        <div>
          <p className="font-semibold text-text-primary">Créditos do Kairogen em {orc.mes}</p>
          <p className="text-text-secondary">
            {orc.usado} de {orc.teto} usados · {orc.disponivel} disponíveis
            {orc.disponivel === 0 && " (imagens pausadas até o próximo mês ou até subir o teto; vídeos seguem)"}
          </p>
        </div>
        {perfil ? (
          <form action={salvarConfigCriativosAction} className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="teto" className="label">
                Teto por mês (créditos)
              </label>
              <input id="teto" name="teto" type="number" min={0} max={100000} defaultValue={orc.teto} className="input w-32" />
            </div>
            <label className="flex items-center gap-2 pb-2">
              <input type="checkbox" name="automaticos" value="1" defaultChecked={orc.automaticos} /> Gestor IA e Monitor podem pedir sozinhos
            </label>
            <button type="submit" className="btn-secondary">
              Salvar
            </button>
          </form>
        ) : (
          <a href="/perfil-agencia" className="text-accent-primary underline">
            Cadastre o perfil da agência para configurar
          </a>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Para aprovar ({aprovar.length})</h2>
        {aprovar.length === 0 ? <p className="text-sm text-text-muted">Nada esperando aprovação.</p> : aprovar.map((p) => <CardCriativo key={p.id} p={p} voltar={voltar} mostrarCliente />)}
      </section>
      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Na fila e em andamento ({fila.length})</h2>
        {fila.length === 0 ? <p className="text-sm text-text-muted">Fila vazia.</p> : fila.map((p) => <CardCriativo key={p.id} p={p} voltar={voltar} mostrarCliente />)}
      </section>
      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Recentes</h2>
        {recentes.length === 0 ? <p className="text-sm text-text-muted">Nenhum ainda.</p> : recentes.map((p) => <CardCriativo key={p.id} p={p} voltar={voltar} mostrarCliente />)}
      </section>
    </div>
  );
}
