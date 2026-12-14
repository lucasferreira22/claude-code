// Destino depois do login: só caminhos internos do CRM ("/..."), nunca outro
// site (evita redirecionamento aberto).
export function destinoSeguro(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s.startsWith("/") || s.startsWith("//") || s.startsWith("/\\")) return null;
  return s.slice(0, 2000);
}
