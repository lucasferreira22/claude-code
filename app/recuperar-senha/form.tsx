"use client";

import Link from "next/link";
import { useFormState, useFormStatus } from "react-dom";
import { recuperarSenha, type RecuperarState } from "@/lib/actions/recuperar-senha";

function Botao({ texto }: { texto: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className="btn-primary w-full"
      disabled={pending}
    >
      {pending ? "Aguarde..." : texto}
    </button>
  );
}

export function RecuperarSenhaForm({ emailInicial }: { emailInicial?: string }) {
  const [state, action] = useFormState<RecuperarState, FormData>(recuperarSenha, {
    etapa: "email",
  });

  if (state.etapa === "email")
    return (
      <form action={action} className="space-y-4">
        <p className="text-sm text-text-secondary">
          Informe o e-mail de login. Vamos enviar um código de 6 dígitos para
          você criar uma nova senha.
        </p>
        <div>
          <label className="label" htmlFor="email">
            E-mail
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="email"
            defaultValue={emailInicial}
            className="input"
          />
        </div>
        {state.erro && (
          <p className="text-sm text-status-error" role="alert">
            {state.erro}
          </p>
        )}
        <input type="hidden" name="acao" value="pedir" />
        <Botao texto="Enviar código" />
        <p className="text-center text-sm">
          <Link href="/login" className="text-accent-primary hover:underline">
            Voltar para o login
          </Link>
        </p>
      </form>
    );

  return (
    <div className="space-y-4">
      <form action={action} className="space-y-4">
        <input type="hidden" name="email" value={state.email} />
        {state.aviso && <p className="text-sm text-text-secondary">{state.aviso}</p>}
        <div>
          <label className="label" htmlFor="codigo">
            Código recebido
          </label>
          <input
            id="codigo"
            name="codigo"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            required
            className="input tracking-[0.4em]"
            placeholder="000000"
          />
        </div>
        <div>
          <label className="label" htmlFor="nova">
            Nova senha (mínimo 8 caracteres)
          </label>
          <input
            id="nova"
            name="nova"
            type="password"
            minLength={8}
            required
            autoComplete="new-password"
            className="input"
          />
        </div>
        <div>
          <label className="label" htmlFor="confirmar">
            Confirme a nova senha
          </label>
          <input
            id="confirmar"
            name="confirmar"
            type="password"
            minLength={8}
            required
            autoComplete="new-password"
            className="input"
          />
        </div>
        {state.erro && (
          <p className="text-sm text-status-error" role="alert">
            {state.erro}
          </p>
        )}
        <input type="hidden" name="acao" value="redefinir" />
        <Botao texto="Redefinir senha" />
      </form>
      <form action={action}>
        <input type="hidden" name="email" value={state.email} />
        <input type="hidden" name="acao" value="pedir" />
        <button type="submit" className="w-full text-center text-sm text-accent-primary hover:underline">
          Não recebeu? Enviar outro código
        </button>
      </form>
    </div>
  );
}
