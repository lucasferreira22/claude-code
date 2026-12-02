// Criptografia simétrica para segredos guardados no banco (tokens OAuth).
// AES-256-GCM com chave derivada do AUTH_SECRET (já existe na Vercel).
// Formato: "v1:<iv>:<tag>:<dados>" (base64url).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

function chave(): Buffer {
  const segredo = process.env.AUTH_SECRET;
  if (!segredo) throw new Error("AUTH_SECRET ausente: não dá para proteger os tokens");
  return createHash("sha256").update(`crm-integracoes:${segredo}`).digest();
}

export function cifrar(texto: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave(), iv);
  const dados = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return ["v1", iv, c.getAuthTag(), dados].map((p) =>
    typeof p === "string" ? p : p.toString("base64url")
  ).join(":");
}

export function decifrar(valor: string): string {
  const [v, iv, tag, dados] = valor.split(":");
  if (v !== "v1" || !iv || !tag || !dados) throw new Error("Segredo em formato inválido");
  const d = createDecipheriv("aes-256-gcm", chave(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    d.update(Buffer.from(dados, "base64url")),
    d.final(),
  ]).toString("utf8");
}
