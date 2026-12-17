import { carregarPerfil, linkPastaDrive } from "@/lib/documentos";
import { salvarPerfilAction } from "@/lib/actions/documentos";

export const metadata = { title: "Perfil da agência" };

export default async function PerfilAgenciaPage({
  searchParams,
}: {
  searchParams: { ok?: string; erro?: string };
}) {
  const p = await carregarPerfil();
  const logo = p?.logo ? `data:${p.logoTipo ?? "image/png"};base64,${Buffer.from(p.logo).toString("base64")}` : null;
  const campo = (nome: string, rotulo: string, valor: string | null | undefined, extra: Record<string, string> = {}) => (
    <div>
      <label htmlFor={nome} className="label">
        {rotulo}
      </label>
      <input id={nome} name={nome} defaultValue={valor ?? ""} className="input w-full" {...extra} />
    </div>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Perfil da agência</h1>
        <p className="text-sm text-text-secondary">
          A marca de todos os documentos (briefing, plano de mídia, proposta, contrato, apresentação): logo, cores,
          contatos e quem assina.
        </p>
      </div>

      {searchParams.ok && <p className="card p-3 text-sm text-status-success">Perfil salvo.</p>}
      {searchParams.erro && <p className="card p-3 text-sm text-status-error">{searchParams.erro}</p>}

      <form action={salvarPerfilAction} className="card space-y-6 p-6" encType="multipart/form-data">
        <section className="space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Marca</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {campo("nome", "Nome da agência *", p?.nome, { required: "required" })}
            {campo("fonte", "Fonte", p?.fonte ?? "Inter")}
            <div>
              <label htmlFor="corPrimaria" className="label">
                Cor principal *
              </label>
              <div className="flex items-center gap-2">
                <input type="color" aria-label="Escolher cor principal" defaultValue={p?.corPrimaria ?? "#0066FF"} className="h-10 w-12 shrink-0 cursor-pointer rounded border border-border bg-transparent" data-espelho="corPrimaria" />
                <input id="corPrimaria" name="corPrimaria" defaultValue={p?.corPrimaria ?? "#0066FF"} className="input w-full" required pattern="#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})" />
              </div>
            </div>
            <div>
              <label htmlFor="corSecundaria" className="label">
                Cor secundária *
              </label>
              <div className="flex items-center gap-2">
                <input type="color" aria-label="Escolher cor secundária" defaultValue={p?.corSecundaria ?? "#0B0E1A"} className="h-10 w-12 shrink-0 cursor-pointer rounded border border-border bg-transparent" data-espelho="corSecundaria" />
                <input id="corSecundaria" name="corSecundaria" defaultValue={p?.corSecundaria ?? "#0B0E1A"} className="input w-full" required pattern="#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})" />
              </div>
            </div>
          </div>
          <div>
            <label htmlFor="logo" className="label">
              Logo (PNG com fundo transparente ou JPG, até 1 MB)
            </label>
            <div className="flex flex-wrap items-center gap-4">
              {logo && (
                <img src={logo} alt="Logo atual" className="h-14 max-w-[180px] rounded border border-border bg-white object-contain p-1" />
              )}
              <input id="logo" name="logo" type="file" accept="image/png,image/jpeg" className="text-sm" />
              {logo && (
                <label className="flex items-center gap-2 text-sm text-text-secondary">
                  <input type="checkbox" name="removerLogo" value="1" /> Remover logo
                </label>
              )}
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Contatos e responsável</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {campo("site", "Site", p?.site)}
            {campo("email", "E-mail", p?.email, { type: "email" })}
            {campo("whatsapp", "WhatsApp (com DDD)", p?.whatsapp, { inputMode: "tel" })}
            {campo("instagram", "Instagram", p?.instagram)}
            {campo("responsavelNome", "Responsável (aparece na capa e nas assinaturas)", p?.responsavelNome)}
            {campo("responsavelCargo", "Cargo do responsável", p?.responsavelCargo)}
            {campo("cnpj", "CNPJ", p?.cnpj)}
            {campo("cidadeUf", "Cidade/UF", p?.cidadeUf)}
          </div>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text-secondary">Google Drive</h2>
          {campo("pastaClientesDriveId", "Pasta \"Clientes\" no Drive (link ou id)", p?.pastaClientesDriveId)}
          <p className="text-xs text-text-muted">
            Cada cliente tem uma pasta aqui dentro. Se o cliente ainda não tiver a pasta definida na ficha, a geração de
            documentos procura uma pasta com o nome dele e, se não achar, cria.
            {p?.pastaClientesDriveId && (
              <>
                {" "}
                <a href={linkPastaDrive(p.pastaClientesDriveId)} target="_blank" rel="noreferrer" className="text-accent-primary hover:underline">
                  Abrir pasta
                </a>
              </>
            )}
          </p>
        </section>

        <div className="flex justify-end">
          <button type="submit" className="btn-primary">
            Salvar perfil
          </button>
        </div>
      </form>
      <script
        dangerouslySetInnerHTML={{
          __html: `document.querySelectorAll('[data-espelho]').forEach(function(c){var t=document.getElementById(c.dataset.espelho);c.addEventListener('input',function(){t.value=c.value});t.addEventListener('input',function(){if(/^#[0-9a-fA-F]{6}$/.test(t.value))c.value=t.value})});`,
        }}
      />
    </div>
  );
}
