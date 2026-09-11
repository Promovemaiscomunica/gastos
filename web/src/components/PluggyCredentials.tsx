import { useState } from 'react';
import { api } from '../api.ts';
import { Button, ErrorBox, Field, Input } from './ui.tsx';

/**
 * A credencial do Pluggy, digitada aqui.
 *
 * No app instalado não existe .env, e cada pessoa usa a PRÓPRIA credencial:
 * ela é testada contra o Pluggy antes de salvar e fica cifrada neste
 * computador. Uma credencial embutida no instalador viajaria dentro dele — e
 * quem a tivesse leria pela API a conta bancária de todos que conectassem.
 */
export function PluggyCredentialsForm({ onSaved }: { onSaved: () => void }) {
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await api.savePluggyCredentials(clientId.trim(), clientSecret.trim());
      setClientSecret('');
      onSaved();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setSalvando(false);
    }
  }

  const link = 'font-medium text-ink underline underline-offset-2 hover:text-accent';

  return (
    <div className="space-y-4 text-sm text-ink-2">
      <ol className="ml-5 list-decimal space-y-1.5">
        <li>
          Em{' '}
          <a href="https://meu.pluggy.ai" target="_blank" rel="noreferrer" className={link}>
            meu.pluggy.ai
          </a>
          , crie a conta gratuita e conecte seus bancos.{' '}
          <strong className="text-ink">
            Só use conectores que te levam para o app do banco — se a tela pedir a senha do seu banco,
            não conecte.
          </strong>
        </li>
        <li>
          Em{' '}
          <a href="https://dashboard.pluggy.ai" target="_blank" rel="noreferrer" className={link}>
            dashboard.pluggy.ai
          </a>
          , crie uma aplicação e copie o <strong className="text-ink">Client ID</strong> e o{' '}
          <strong className="text-ink">Client Secret</strong>.
        </li>
        <li>
          Cole os dois abaixo. O app testa com o Pluggy antes de salvar, e o segredo fica cifrado neste
          computador — ele nunca volta para a tela.
        </li>
      </ol>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Client ID">
          <Input value={clientId} onChange={setClientId} placeholder="00000000-0000-0000-0000-000000000000" />
        </Field>
        <Field label="Client Secret">
          <Input value={clientSecret} onChange={setClientSecret} type="password" />
        </Field>
      </div>

      {erro && <ErrorBox message={erro} />}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={salvar} disabled={salvando || !clientId.trim() || !clientSecret.trim()}>
          {salvando ? 'Testando…' : 'Testar e salvar'}
        </Button>
        <span className="text-xs text-ink-3">
          Sem Pluggy, importar o extrato em OFX/CSV dá conta de tudo — nenhuma função do app depende dele.
        </span>
      </div>
    </div>
  );
}
