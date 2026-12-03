import { RecuperarSenhaForm } from "./form";

export const dynamic = "force-dynamic";

export default function RecuperarSenhaPage({
  searchParams,
}: {
  searchParams: { email?: string };
}) {
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <img src="/logo-focus.svg" alt="Focus Digital" className="mb-3 h-12 w-auto dark:hidden" />
          <img
            src="/logo-focus-branco.svg"
            alt="Focus Digital"
            className="mb-3 hidden h-12 w-auto dark:block"
          />
          <p className="text-sm text-text-secondary">Redefinir senha</p>
        </div>
        <div className="card p-6">
          <RecuperarSenhaForm emailInicial={searchParams.email} />
        </div>
      </div>
    </main>
  );
}
