import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { createClient } from "@/lib/actions/clients";
import { getMetaAdAccounts } from "@/lib/meta";
import { ClientForm } from "@/components/client-form";

export default async function NovoClientePage() {
  const [agencies, users, services, stages, metaAdAccounts] =
    await Promise.all([
      prisma.partnerAgency.findMany({
        select: { id: true, nome: true },
        orderBy: { nome: "asc" },
      }),
      prisma.user.findMany({
        select: { id: true, nome: true },
        orderBy: { nome: "asc" },
      }),
      prisma.service.findMany({
        where: { ativo: true },
        select: { id: true, nome: true, parentId: true },
        orderBy: [{ ordem: "asc" }, { nome: "asc" }],
      }),
      prisma.pipelineStage.findMany({
        orderBy: { ordem: "asc" },
        select: { id: true, nome: true, cor: true },
      }),
      getMetaAdAccounts(),
    ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/clientes" className="text-sm text-accent-primary hover:underline">
            ← Voltar para clientes
          </Link>
          <h1 className="mt-1 text-2xl font-bold">Novo cliente</h1>
        </div>
        <Link href="/importar" className="btn-secondary">
          Importar CSV
        </Link>
      </div>

      <ClientForm
        action={createClient}
        agencies={agencies}
        users={users}
        services={services}
        stages={stages}
        metaAdAccounts={metaAdAccounts}
        submitLabel="Cadastrar cliente"
        cancelHref="/clientes"
      />
    </div>
  );
}
