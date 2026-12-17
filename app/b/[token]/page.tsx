import { briefingPorToken, carregarPerfil } from "@/lib/documentos";
import { FormBriefing } from "./form-briefing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Briefing", robots: { index: false, follow: false } };

// Página pública: o cliente responde o briefing pelo link (sem login).
export default async function BriefingPublico({ params }: { params: { token: string } }) {
  const [b, perfil] = await Promise.all([briefingPorToken(params.token), carregarPerfil()]);
  const logo = perfil?.logo
    ? `data:${perfil.logoTipo ?? "image/png"};base64,${Buffer.from(perfil.logo).toString("base64")}`
    : null;
  const cor = perfil?.corPrimaria ?? "#0066FF";

  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <header className="mb-6 flex flex-col items-center gap-3 text-center">
        {logo ? (
          <img src={logo} alt={perfil?.nome ?? ""} className="h-14 max-w-[220px] object-contain" />
        ) : (
          perfil?.nome && <p className="text-lg font-bold">{perfil.nome}</p>
        )}
        <div className="h-1 w-16 rounded" style={{ backgroundColor: cor }} />
      </header>
      {!b ? (
        <div className="card p-6 text-center text-sm text-text-secondary">
          Este link não é válido. Peça um novo link para a agência.
        </div>
      ) : b.status === "RESPONDIDO" ? (
        <div className="card p-6 text-center">
          <h1 className="text-xl font-bold">Obrigado!</h1>
          <p className="mt-2 text-sm text-text-secondary">
            Recebemos as respostas de {b.client.nomeRazaoSocial}. A equipe {perfil?.nome ? `da ${perfil.nome} ` : ""}
            entra em contato com os próximos passos.
          </p>
        </div>
      ) : (
        <FormBriefing token={params.token} cliente={b.client.nomeRazaoSocial} modelo={b.modelo} cor={cor} />
      )}
    </main>
  );
}
