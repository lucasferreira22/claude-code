"use server";

import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { emitirCodigo, urlRetorno, validarPedido } from "@/lib/mcp/oauth";

// Os campos do pedido vêm do formulário da tela de autorização e são
// validados de novo aqui (não confia no que veio do navegador).
function pedidoDo(formData: FormData) {
  const p: Record<string, string | undefined> = {};
  for (const k of ["client_id", "redirect_uri", "response_type", "state", "code_challenge", "code_challenge_method", "resource"]) {
    const v = formData.get(k);
    if (typeof v === "string" && v !== "") p[k] = v;
  }
  return p;
}

export async function permitirConexao(formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { pedido } = await validarPedido(pedidoDo(formData));
  const codigo = await emitirCodigo(pedido, session.user.id);
  redirect(urlRetorno(pedido.redirectUri, { code: codigo, state: pedido.state }));
}

export async function negarConexao(formData: FormData) {
  const { pedido } = await validarPedido(pedidoDo(formData));
  redirect(
    urlRetorno(pedido.redirectUri, {
      error: "access_denied",
      error_description: "O usuário não permitiu o acesso.",
      state: pedido.state,
    })
  );
}
