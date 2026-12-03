import Link from "next/link";
import { auth } from "@/auth";
import { AlterarSenhaForm } from "@/components/alterar-senha-form";

export default async function ContaPage() {
  const session = await auth();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Minha conta</h1>
        <p className="text-sm text-text-secondary">
          {session?.user?.name} · {session?.user?.email}
        </p>
      </div>
      <section className="card p-6">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-text-secondary">
          Alterar senha
        </h2>
        <AlterarSenhaForm />
        <p className="mt-4 text-sm">
          <Link
            href={`/recuperar-senha?email=${encodeURIComponent(session?.user?.email ?? "")}`}
            className="text-accent-primary hover:underline"
          >
            Esqueci a senha atual — receber um código por e-mail
          </Link>
        </p>
      </section>
    </div>
  );
}
