import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { LoginForm } from "./login-form";
import { destinoSeguro } from "@/lib/destino";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: { senha?: string; callbackUrl?: string };
}) {
  const destino = destinoSeguro(searchParams.callbackUrl);
  const session = await auth();
  if (session?.user) redirect(destino ?? "/painel");

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <img
            src="/logo-focus.svg"
            alt="Focus Digital"
            className="mb-3 h-12 w-auto dark:hidden"
          />
          <img
            src="/logo-focus-branco.svg"
            alt="Focus Digital"
            className="mb-3 hidden h-12 w-auto dark:block"
          />
          <p className="text-sm text-text-secondary">CRM · Gestão de clientes</p>
        </div>
        {searchParams.senha === "redefinida" && (
          <p className="card mb-4 p-3 text-center text-sm text-status-success">
            Senha redefinida. Entre com a nova senha.
          </p>
        )}
        <div className="card p-6">
          <LoginForm callbackUrl={destino} />
          <p className="mt-4 text-center text-sm">
            <Link href="/recuperar-senha" className="text-accent-primary hover:underline">
              Esqueci minha senha
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
