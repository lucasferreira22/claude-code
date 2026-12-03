// Recuperação de senha por código de 6 dígitos enviado ao e-mail de login.
import { createHmac, randomInt, timingSafeEqual } from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { enviarEmail } from "@/lib/email";

const VALIDADE_MIN = 15;
const MAX_TENTATIVAS = 5;
const MAX_CODIGOS_JANELA = 3; // pedidos de código por usuário a cada 15 min

function hmac(userId: string, codigo: string): string {
  const segredo = process.env.AUTH_SECRET;
  if (!segredo) throw new Error("AUTH_SECRET ausente");
  return createHmac("sha256", segredo).update(`reset:${userId}:${codigo}`).digest("hex");
}

// Gera e envia um código. Não revela se o e-mail existe: quem chama mostra
// sempre a mesma mensagem. Retorna false só se o envio do e-mail falhar.
export async function solicitarCodigo(email: string): Promise<{ enviado: boolean; erro?: string }> {
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: { id: true, nome: true, email: true },
  });
  if (!user) return { enviado: true };

  const desde = new Date(Date.now() - VALIDADE_MIN * 60_000);
  const recentes = await prisma.passwordResetCode.count({
    where: { userId: user.id, criadoEm: { gte: desde } },
  });
  if (recentes >= MAX_CODIGOS_JANELA)
    return { enviado: false, erro: "Muitos pedidos de código. Aguarde 15 minutos e tente de novo." };

  const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await prisma.$transaction([
    // Só o código mais novo vale.
    prisma.passwordResetCode.updateMany({
      where: { userId: user.id, usadoEm: null },
      data: { usadoEm: new Date() },
    }),
    prisma.passwordResetCode.create({
      data: {
        userId: user.id,
        codigoHash: hmac(user.id, codigo),
        expiraEm: new Date(Date.now() + VALIDADE_MIN * 60_000),
      },
    }),
  ]);

  try {
    await enviarEmail({
      para: user.email,
      assunto: `Código para redefinir sua senha: ${codigo}`,
      texto:
        `Olá, ${user.nome}!\n\n` +
        `Seu código para redefinir a senha do CRM Focus Digital é: ${codigo}\n\n` +
        `Ele vale por ${VALIDADE_MIN} minutos e só pode ser usado uma vez.\n` +
        `Se não foi você que pediu, ignore este e-mail — sua senha continua a mesma.`,
      html:
        `<p>Olá, ${escapar(user.nome)}!</p>` +
        `<p>Seu código para redefinir a senha do <b>CRM Focus Digital</b> é:</p>` +
        `<p style="font-size:28px;font-weight:bold;letter-spacing:6px">${codigo}</p>` +
        `<p>Ele vale por ${VALIDADE_MIN} minutos e só pode ser usado uma vez.</p>` +
        `<p style="color:#666">Se não foi você que pediu, ignore este e-mail — sua senha continua a mesma.</p>`,
    });
    return { enviado: true };
  } catch (e) {
    console.error("Falha ao enviar código de senha:", e instanceof Error ? e.message : e);
    return { enviado: false, erro: "Não foi possível enviar o e-mail agora. Tente de novo em instantes." };
  }
}

function escapar(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// Confere o código e troca a senha. Erros genéricos para não dar pistas.
export async function redefinirComCodigo(
  email: string,
  codigo: string,
  novaSenha: string
): Promise<{ ok: boolean; erro?: string }> {
  const invalido = { ok: false, erro: "Código inválido ou expirado. Peça um novo código." };
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: { id: true },
  });
  if (!user || !/^\d{6}$/.test(codigo)) return invalido;

  const reg = await prisma.passwordResetCode.findFirst({
    where: { userId: user.id, usadoEm: null, expiraEm: { gt: new Date() } },
    orderBy: { criadoEm: "desc" },
  });
  if (!reg || reg.tentativas >= MAX_TENTATIVAS) return invalido;

  const a = Buffer.from(hmac(user.id, codigo), "hex");
  const b = Buffer.from(reg.codigoHash, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    await prisma.passwordResetCode.update({
      where: { id: reg.id },
      data: { tentativas: { increment: 1 } },
    });
    const restantes = MAX_TENTATIVAS - reg.tentativas - 1;
    return {
      ok: false,
      erro: restantes > 0 ? `Código incorreto. Restam ${restantes} tentativa(s).` : invalido.erro,
    };
  }

  // Marca como usado só se ninguém usou antes (uso único, atômico).
  const usado = await prisma.passwordResetCode.updateMany({
    where: { id: reg.id, usadoEm: null },
    data: { usadoEm: new Date() },
  });
  if (usado.count !== 1) return invalido;

  await prisma.user.update({
    where: { id: user.id },
    data: { senhaHash: await bcrypt.hash(novaSenha, 10) },
  });
  return { ok: true };
}
