import { prisma } from "@/lib/prisma";
import { carregarPerfil } from "@/lib/documentos";
import { ListaDocumentos } from "@/components/documentos-ui";

export const metadata = { title: "Documentos" };

export default async function DocumentosPage({ searchParams }: { searchParams: { docErro?: string } }) {
  const [abertos, prontos, perfil] = await Promise.all([
    prisma.documento.findMany({
      where: { status: { in: ["PEDIDO", "GERANDO", "ERRO"] } },
      orderBy: { criadoEm: "asc" },
      include: { client: { select: { id: true, nomeRazaoSocial: true } } },
    }),
    prisma.documento.findMany({
      where: { status: "PRONTO" },
      orderBy: { geradoEm: "desc" },
      take: 30,
      include: { client: { select: { id: true, nomeRazaoSocial: true } } },
    }),
    carregarPerfil(),
  ]);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Documentos</h1>
        <p className="text-sm text-text-secondary">
          Briefing, plano de mídia, proposta, contrato e apresentação. Peça na ficha do cliente; a tarefa agendada gera
          seguindo a versão atual da skill no Playbook e salva na pasta do cliente no Drive.
        </p>
      </div>
      {!perfil && (
        <p className="card p-3 text-sm text-status-warning">
          Cadastre o <a href="/perfil-agencia" className="underline">perfil da agência</a> (logo, cores e contatos) antes
          de gerar documentos.
        </p>
      )}
      {searchParams.docErro && <p className="card p-3 text-sm text-status-error">{searchParams.docErro}</p>}
      <section className="card p-6">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-secondary">
          Na fila ({abertos.length})
        </h2>
        <ListaDocumentos docs={abertos} voltar="/gestor-ia/documentos" mostrarCliente />
      </section>
      <section className="card p-6">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-text-secondary">Prontos recentes</h2>
        <ListaDocumentos docs={prontos} voltar="/gestor-ia/documentos" mostrarCliente />
      </section>
    </div>
  );
}
