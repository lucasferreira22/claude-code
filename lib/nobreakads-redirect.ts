import { CALLBACK_PATH } from "@/lib/nobreakads-oauth";

// URL de retorno do login (redirect_uri). Fixa por NOBREAKADS_REDIRECT_URI ou
// derivada do domínio em que o CRM está aberto.
export function redirectUriDe(origin: string): string {
  return (
    process.env.NOBREAKADS_REDIRECT_URI?.trim() ||
    `${origin.replace(/\/$/, "")}${CALLBACK_PATH}`
  );
}

export const COOKIE_OAUTH = "nb_oauth";
