"use server";

import { redirect } from "next/navigation";
import { solicitarCodigo, redefinirComCodigo } from "@/lib/recuperar-senha";

export type RecuperarState =
  | { etapa: "email"; erro?: string }
  | { etapa: "codigo"; email: string; aviso?: string; erro?: string };

// Uma action para as duas etapas: pedir o código e redefinir a senha.
export async function recuperarSenha(
  prev: RecuperarState,
  formData: FormData
): Promise<RecuperarState> {
  const acao = String(formData.get("acao") ?? "");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!email) return { etapa: "email", erro: "Informe o e-mail de login." };

  if (acao === "pedir") {
    const r = await solicitarCodigo(email);
    if (!r.enviado)
      return prev.etapa === "codigo"
        ? { ...prev, erro: r.erro }
        : { etapa: "email", erro: r.erro };
    return {
      etapa: "codigo",
      email,
      aviso:
        "Se este e-mail estiver cadastrado, enviamos um código de 6 dígitos. Confira também o spam.",
    };
  }

  // acao === "redefinir"
  const codigo = String(formData.get("codigo") ?? "").replace(/\D/g, "");
  const nova = String(formData.get("nova") ?? "");
  const confirmar = String(formData.get("confirmar") ?? "");
  const volta = (erro: string): RecuperarState => ({ etapa: "codigo", email, erro });
  if (nova.length < 8) return volta("A nova senha precisa ter pelo menos 8 caracteres.");
  if (nova !== confirmar) return volta("A confirmação não bate com a nova senha.");

  const r = await redefinirComCodigo(email, codigo, nova);
  if (!r.ok) return volta(r.erro ?? "Não foi possível redefinir.");
  redirect("/login?senha=redefinida");
}
