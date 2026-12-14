import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { ErroOAuth, validarPedido } from "@/lib/mcp/oauth";
import { negarConexao, permitirConexao } from "@/lib/actions/oauth";

export const dynamic = "force-dynamic";

// Tela que o Claude abre ao conectar o CRM: login do CRM + "Permitir".
export default async function AutorizarPage({
  searchParams,
}: {
  searchParams: Record<string, string | undefined>;
}) {
  const session = await auth();
  if (!session?.user) {
    const volta = `/oauth/autorizar?${new URLSearchParams(
      Object.entries(searchParams).filter(([, v]) => typeof v === "string") as [string, string][]
    ).toString()}`;
    redirect(`/login?callbackUrl=${encodeURIComponent(volta)}`);
  }

  let app: Awaited<ReturnType<typeof validarPedido>>["app"] | null = null;
  let erro: string | null = null;
  try {
    app = (await validarPedido(searchParams)).app;
  } catch (e) {
    erro = e instanceof ErroOAuth ? e.message : "Pedido de autorização inválido.";
  }

  const ocultos = ["client_id", "redirect_uri", "response_type", "state", "code_challenge", "code_challenge_method", "resource"]
    .filter((k) => searchParams[k])
    .map((k) => <input key={k} type="hidden" name={k} value={searchParams[k]} />);
  const destino = (() => {
    try {
      return new URL(searchParams.redirect_uri ?? "").host;
    } catch {
      return "";
    }
  })();

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface-page px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <img src="/logo-focus.svg" alt="Focus Digital" className="mb-3 h-10 w-auto dark:hidden" />
          <img src="/logo-focus-branco.svg" alt="Focus Digital" className="mb-3 hidden h-10 w-auto dark:block" />
        </div>

        <div className="card space-y-5 p-6">
          {erro || !app ? (
            <>
              <h1 className="text-lg font-bold">Não foi possível conectar</h1>
              <p className="text-sm text-status-error">{erro}</p>
            </>
          ) : (
            <>
              <div>
                <h1 className="text-lg font-bold">Conectar “{app.nome}” ao CRM</h1>
                <p className="mt-1 text-sm text-text-secondary">
                  Entrando como <strong>{session!.user!.name ?? session!.user!.email}</strong>.
                </p>
              </div>

              <div className="space-y-2 text-sm">
                <p className="font-medium text-text-primary">Ao permitir, ele poderá, em seu nome:</p>
                <ul className="list-disc space-y-1 pl-5 text-text-secondary">
                  <li>consultar clientes, funil, financeiro, hospedagens, serviços, agências e o Gestor IA;</li>
                  <li>cadastrar e alterar clientes, notas, etapas, cobranças, serviços e agências;</li>
                  <li>marcar pagamentos e renovações, e aplicar ações do Gestor IA (com prévia).</li>
                </ul>
                <p className="text-xs text-text-muted">
                  O acesso vale até você desconectar em Administração → Integrações. Retorno para: {destino}
                </p>
              </div>

              <div className="flex gap-2">
                <form action={permitirConexao} className="flex-1">
                  {ocultos}
                  <button type="submit" className="btn-primary w-full">
                    Permitir
                  </button>
                </form>
                <form action={negarConexao} className="flex-1">
                  {ocultos}
                  <button type="submit" className="btn-secondary w-full">
                    Cancelar
                  </button>
                </form>
              </div>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
