/**
 * Gestão dos tokens de agente externo de um projeto.
 *
 * O token em claro só existe na resposta da criação: ele é exibido uma única
 * vez, com botão de copiar e exemplos de uso para os agentes mais comuns.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Bot, Copy, Plus, Trash2, TriangleAlert } from 'lucide-react';
import type { AgentToken, AgentTokenCreated } from '@editmytex/shared';
import { t } from '@editmytex/shared';
import { errorMessage } from '../api/client';
import {
  useAgentTokens,
  useCreateAgentToken,
  useRevokeAgentToken,
} from '../api/agentTokens';
import { formatDateTime } from '../lib/format';
import { Button, Dialog, TextField, useToast } from '../ui';

const DEFAULT_EXPIRES_HOURS = '24';
const MAX_EXPIRES_HOURS = 720;

type TokenStatus = 'active' | 'expired' | 'revoked';

function tokenStatus(token: AgentToken): TokenStatus {
  if (token.revokedAt) return 'revoked';
  const expiresAt = new Date(token.expiresAt).getTime();
  return Number.isFinite(expiresAt) && expiresAt <= Date.now() ? 'expired' : 'active';
}

function statusLabel(status: TokenStatus): string {
  if (status === 'revoked') return t('Revogado');
  if (status === 'expired') return t('Expirado');
  return t('Ativo');
}

/** Exemplos de configuração; todos usam o mesmo header Bearer. */
function usageExamples(baseUrl: string, token: string): Array<{ label: string; code: string }> {
  return [
    {
      label: 'Claude Code',
      code: [
        `export EDITMYTEX_AGENT_BASE_URL="${baseUrl}"`,
        `export EDITMYTEX_AGENT_TOKEN="${token}"`,
        'curl -H "Authorization: Bearer $EDITMYTEX_AGENT_TOKEN" \\',
        '  "$EDITMYTEX_AGENT_BASE_URL/agent"',
      ].join('\n'),
    },
    {
      label: 'Qwen Code',
      code: [
        `export QWEN_CODE_BASE_URL="${baseUrl}"`,
        `export QWEN_CODE_API_KEY="${token}"`,
        'curl -H "Authorization: Bearer $QWEN_CODE_API_KEY" \\',
        '  "$QWEN_CODE_BASE_URL/agent"',
      ].join('\n'),
    },
    {
      label: 'Codex',
      code: [
        `export CODEX_BASE_URL="${baseUrl}"`,
        `export CODEX_API_KEY="${token}"`,
        'curl -H "Authorization: Bearer $CODEX_API_KEY" \\',
        '  "$CODEX_BASE_URL/agent"',
      ].join('\n'),
    },
  ];
}

function TokenReveal({
  created,
  copied,
  onCopy,
}: {
  created: AgentTokenCreated;
  copied: boolean;
  onCopy: () => void;
}) {
  const baseUrl = typeof window === 'undefined' ? '/api' : `${window.location.origin}/api`;

  return (
    <section className="agent-tokens__reveal" aria-live="polite">
      <div className="agent-tokens__reveal-head">
        <TriangleAlert size={18} aria-hidden="true" />
        <h3 className="agent-tokens__subtitle">{t('Token criado — copie agora')}</h3>
      </div>
      <p className="agent-tokens__warning">
        {t('Este token não será mostrado de novo. Guarde-o em um lugar seguro.')}
      </p>

      <div className="agent-tokens__token-row">
        <code className="agent-tokens__token">{created.token}</code>
        <Button
          variant="primary"
          size="sm"
          iconLeft={<Copy size={15} aria-hidden="true" />}
          aria-label={copied ? t('Token copiado') : t('Copiar token')}
          onClick={onCopy}
        >
          {copied ? t('Copiado') : t('Copiar')}
        </Button>
      </div>

      <p className="agent-tokens__hint">
        {t('Base URL do editMytex: {baseUrl}. O endpoint raiz é GET /api/agent.', {
          baseUrl,
        })}
      </p>

      <div className="agent-tokens__examples">
        {usageExamples(baseUrl, created.token).map((example) => (
          <div className="agent-tokens__example" key={example.label}>
            <h4 className="agent-tokens__example-title">{example.label}</h4>
            <pre className="agent-tokens__code">
              <code>{example.code}</code>
            </pre>
          </div>
        ))}
      </div>
    </section>
  );
}

export interface AgentTokensDialogProps {
  open: boolean;
  projectId: string;
  onClose: () => void;
}

/** Lista, cria e revoga tokens de agente do projeto (somente o dono). */
export function AgentTokensDialog({ open, projectId, onClose }: AgentTokensDialogProps) {
  const tokensQuery = useAgentTokens(projectId, open);
  const createToken = useCreateAgentToken(projectId);
  const revokeToken = useRevokeAgentToken(projectId);
  const toast = useToast();

  const [agentName, setAgentName] = useState('');
  const [model, setModel] = useState('');
  const [expiresInHours, setExpiresInHours] = useState(DEFAULT_EXPIRES_HOURS);
  const [formError, setFormError] = useState('');
  const [created, setCreated] = useState<AgentTokenCreated | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<AgentToken | null>(null);

  // Ao fechar, descarta o token em claro: ele não pode ser recuperado depois.
  useEffect(() => {
    if (open) return;
    setAgentName('');
    setModel('');
    setExpiresInHours(DEFAULT_EXPIRES_HOURS);
    setFormError('');
    setCreated(null);
    setCopied(false);
    setRevokeTarget(null);
  }, [open]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = agentName.trim();
    const modelValue = model.trim();
    const hours = Number(expiresInHours);

    if (!name) {
      setFormError(t('Informe o nome do agente.'));
      return;
    }
    if (!modelValue) {
      setFormError(t('Informe o modelo do agente.'));
      return;
    }
    if (!Number.isInteger(hours) || hours < 1 || hours > MAX_EXPIRES_HOURS) {
      setFormError(t('A validade deve ser um número entre 1 e 720 horas.'));
      return;
    }

    setFormError('');
    createToken.mutate(
      { agentName: name, model: modelValue, expiresInHours: hours },
      {
        onSuccess: (result) => {
          setCreated(result);
          setCopied(false);
          setAgentName('');
          setModel('');
          setExpiresInHours(DEFAULT_EXPIRES_HOURS);
          toast.push(t('Token criado. Copie-o agora.'));
        },
        onError: (error) => setFormError(errorMessage(error)),
      },
    );
  };

  const copyToken = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.token);
      setCopied(true);
      toast.push(t('Token copiado.'));
    } catch {
      toast.push(t('Não foi possível copiar o token.'), 'error');
    }
  };

  const revoke = (token: AgentToken) => {
    revokeToken.mutate(token.id, {
      onSuccess: () => {
        toast.push(t('Token revogado.'));
        setRevokeTarget(null);
      },
      onError: (error) => toast.push(errorMessage(error), 'error'),
    });
  };

  const tokens = tokensQuery.data ?? [];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('Agentes e tokens')}
      info={t('Gere tokens temporários para agentes externos editarem este projeto. Só o dono pode gerenciá-los.')}
      size="lg"
      submitOnEnter={false}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t('Fechar')}
        </Button>
      }
    >
      <div className="agent-tokens">
        {created ? (
          <TokenReveal created={created} copied={copied} onCopy={() => void copyToken()} />
        ) : null}

        <section className="agent-tokens__section" aria-labelledby="agent-tokens-new">
          <h3 className="agent-tokens__subtitle" id="agent-tokens-new">
            {t('Novo token')}
          </h3>
          <p className="agent-tokens__hint">
            {t('Escolha o nome e o modelo do agente. O token aparece uma única vez; guarde-o antes de fechar.')}
          </p>
          <form className="agent-tokens__form" onSubmit={submit}>
            <div className="agent-tokens__form-row">
              <TextField
                label={t('Nome do agente')}
                placeholder={t('Ex.: Qwen Code')}
                value={agentName}
                onChange={(event) => setAgentName(event.target.value)}
                autoFocus
                maxLength={80}
              />
              <TextField
                label={t('Modelo')}
                placeholder={t('Ex.: Qwen 4.8Max')}
                value={model}
                onChange={(event) => setModel(event.target.value)}
                maxLength={80}
              />
              <TextField
                label={t('Validade (horas)')}
                type="number"
                min={1}
                max={MAX_EXPIRES_HOURS}
                step={1}
                value={expiresInHours}
                onChange={(event) => setExpiresInHours(event.target.value)}
                hint={t('Padrão: 24 horas. Máximo: 720.')}
              />
            </div>
            {formError ? (
              <p className="field__error" role="alert">
                {formError}
              </p>
            ) : null}
            <div className="agent-tokens__form-actions">
              <Button
                type="submit"
                variant="primary"
                iconLeft={<Plus size={16} aria-hidden="true" />}
                loading={createToken.isPending}
              >
                {t('Gerar token')}
              </Button>
            </div>
          </form>
        </section>

        <section className="agent-tokens__section" aria-labelledby="agent-tokens-list">
          <h3 className="agent-tokens__subtitle" id="agent-tokens-list">
            {t('Tokens do projeto')}
          </h3>
          {tokensQuery.isLoading ? (
            <p className="panel-empty">{t('Carregando tokens…')}</p>
          ) : tokensQuery.isError ? (
            <p className="panel-empty" role="alert">
              {t('Não foi possível carregar os tokens.')}
            </p>
          ) : tokens.length === 0 ? (
            <p className="panel-empty">{t('Nenhum token criado ainda.')}</p>
          ) : (
            <ul className="agent-tokens__list" aria-label={t('Tokens do projeto')}>
              {tokens.map((token) => {
                const status = tokenStatus(token);
                return (
                  <li className="agent-tokens__item" key={token.id}>
                    <div className="agent-tokens__item-head">
                      <span className="agent-tokens__item-name">
                        <Bot size={15} aria-hidden="true" />
                        {token.agentName}
                      </span>
                      <span
                        className={[
                          'agent-tokens__status',
                          `agent-tokens__status--${status}`,
                        ].join(' ')}
                      >
                        {statusLabel(status)}
                      </span>
                    </div>
                    <div className="agent-tokens__item-details">
                      <span>{t('Modelo: {model}', { model: token.model })}</span>
                      <span>
                        {t('Criado em {date}', { date: formatDateTime(token.createdAt) })}
                      </span>
                      <span>
                        {t('Expira em {date}', { date: formatDateTime(token.expiresAt) })}
                      </span>
                      {token.revokedAt ? (
                        <span>
                          {t('Revogado em {date}', {
                            date: formatDateTime(token.revokedAt),
                          })}
                        </span>
                      ) : null}
                      <span>{t('Emitido por {issuerName}', { issuerName: token.issuerName })}</span>
                    </div>

                    {revokeTarget?.id === token.id ? (
                      <div className="agent-tokens__confirm">
                        <p>
                          {t(
                            'Revogar o token de {agentName}? O agente perde o acesso imediatamente.',
                            { agentName: token.agentName },
                          )}
                        </p>
                        <div className="agent-tokens__confirm-actions">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setRevokeTarget(null)}
                          >
                            {t('Cancelar')}
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            loading={revokeToken.isPending}
                            aria-label={t('Confirmar revogação do token de {agentName}', {
                              agentName: token.agentName,
                            })}
                            onClick={() => revoke(token)}
                          >
                            {t('Revogar')}
                          </Button>
                        </div>
                      </div>
                    ) : status === 'active' ? (
                      <Button
                        variant="danger"
                        size="sm"
                        iconLeft={<Trash2 size={14} aria-hidden="true" />}
                        aria-label={t('Revogar token de {agentName}', {
                          agentName: token.agentName,
                        })}
                        onClick={() => setRevokeTarget(token)}
                      >
                        {t('Revogar')}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </Dialog>
  );
}
