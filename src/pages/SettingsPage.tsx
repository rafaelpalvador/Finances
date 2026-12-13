import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, RotateCcw, Trash2, Upload } from 'lucide-react';
import {
  clearAllUserData,
  db,
  exportDatabaseJson,
  importDatabaseJson,
  resetAllAccountBalances,
  updateSettings,
} from '../db/database';
import { ensureSeeded } from '../db/seed';
import { formatBRL } from '../utils/format';

interface SettingsPageProps {
  onNotify: (msg: string) => void;
}

export function SettingsPage({ onNotify }: SettingsPageProps) {
  const importRef = useRef<HTMLInputElement>(null);
  const settings = useLiveQuery(() => db.settings.get('default'));
  const accounts = useLiveQuery(() => db.accounts.toArray(), []) ?? [];
  const budgets = useLiveQuery(() => db.budgets.toArray(), []) ?? [];
  const learnings = useLiveQuery(() => db.categoryLearnings.toArray(), []) ?? [];

  const [income, setIncome] = useState('0');
  const [savingsGoal, setSavingsGoal] = useState('0');
  const [autoApprove, setAutoApprove] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setIncome(String(settings.monthlyExpectedIncome));
    setSavingsGoal(String(settings.savingsGoalMonthly));
    setAutoApprove(Boolean(settings.autoApproveNotifications));
  }, [settings]);

  async function saveGeneral(e: React.FormEvent) {
    e.preventDefault();
    await updateSettings({
      monthlyExpectedIncome: Math.max(0, Number(income.replace(',', '.')) || 0),
      savingsGoalMonthly: Math.max(0, Number(savingsGoal.replace(',', '.')) || 0),
      autoApproveNotifications: autoApprove,
    });
    onNotify('Metas de renda e poupança atualizadas.');
  }

  async function updateAccountBalance(id: string, name: string, value: string) {
    const num = Number(value.replace(',', '.')) || 0;
    await db.accounts.update(id, { balance: Number(num.toFixed(2)) });
    onNotify(`Valor de "${name}" atualizado para ${formatBRL(num)}.`);
  }

  async function zeroSingleAccount(id: string, name: string) {
    await db.accounts.update(id, { balance: 0 });
    onNotify(`"${name}" zerado para R$ 0,00.`);
  }

  async function handleZeroOnlyBalances() {
    await resetAllAccountBalances();
    onNotify('Saldos e faturas de todas as contas/cartões foram zerados para R$ 0,00.');
  }

  async function updateBudgetLimit(id: string, value: string) {
    const num = Math.max(0, Number(value.replace(',', '.')) || 0);
    await db.budgets.update(id, { monthlyLimit: num });
  }

  async function handleExportJson() {
    const content = await exportDatabaseJson();
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexo-financas-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Backup JSON exportado (sua API Key Gemini foi omitida por segurança).');
  }

  async function handleExportCsv() {
    const txs = await db.transactions.orderBy('date').reverse().toArray();
    const header = 'Data,Estabelecimento,Tipo,Categoria,Valor,Origem,Status';
    const rows = txs.map(
      (t) =>
        `${t.date},"${t.merchant.replace(/"/g, '""')}",${t.type},"${t.category}",${t.amount.toFixed(
          2,
        )},${t.origin},${t.status}`,
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexo-financas-extrato-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Extrato CSV exportado.');
  }

  async function handleImportJson(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await importDatabaseJson(text);
      onNotify('Backup restaurado com sucesso!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao importar arquivo JSON.');
    }
    e.target.value = '';
  }

  async function handleResetDemo() {
    await ensureSeeded(true);
    setConfirmClearAll(false);
    onNotify('Dados de demonstração restaurados.');
  }

  async function handleStartFresh() {
    await clearAllUserData();
    setConfirmClearAll(false);
    onNotify('Todos os números, faturas, gastos, notas e metas foram zerados para R$ 0,00!');
  }

  return (
    <div className="stack-md">
      <header className="page-header">
        <div>
          <h1 className="page-title">Configurações & Dados Locais</h1>
          <p className="page-subtitle">
            Zere todos os números, ajuste saldos/faturas individuais ou exporte backups do IndexedDB.
          </p>
        </div>
      </header>

      {/* Contas & Cartões — Editar Saldos ou Zerar Faturas */}
      <section className="surface stack-sm">
        <div className="surface-header" style={{ marginBottom: 4 }}>
          <div>
            <h2 className="surface-title">Saldos de Contas & Faturas de Cartões</h2>
            <p className="surface-caption">
              Edite ou zere individualmente qualquer conta ou fatura aberta de cartão.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void handleZeroOnlyBalances()}
          >
            <RotateCcw size={14} />
            Zerar todos os saldos/faturas
          </button>
        </div>

        <div className="row-list">
          {accounts.map((acc) => (
            <div key={acc.id} className="row-item" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div style={{ minWidth: 160, flex: 1 }}>
                <strong style={{ fontSize: 13.5 }}>{acc.name}</strong>
                <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  {acc.type === 'credit_card' ? 'Fatura aberta atual (R$)' : 'Saldo atual (R$)'}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  key={`${acc.id}-${acc.balance}`}
                  type="number"
                  step="0.01"
                  className="input mono"
                  style={{ width: 126, textAlign: 'right', padding: '6px 9px' }}
                  defaultValue={acc.balance}
                  onBlur={(e) => void updateAccountBalance(acc.id, acc.name, e.target.value)}
                  aria-label={`Valor de ${acc.name}`}
                />
                <button
                  type="button"
                  className="btn btn-subtle btn-sm"
                  onClick={() => void zeroSingleAccount(acc.id, acc.name)}
                >
                  Zerar
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="grid-2">
        <form onSubmit={saveGeneral} className="surface stack-sm">
          <h2 className="surface-title">Parâmetros do "Livre para Gastar"</h2>
          <label className="field">
            <span className="field-label">Renda Mensal Esperada (R$)</span>
            <input
              className="input mono"
              value={income}
              onChange={(e) => setIncome(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">Meta Mensal de Poupança / Investimento (R$)</span>
            <input
              className="input mono"
              value={savingsGoal}
              onChange={(e) => setSavingsGoal(e.target.value)}
            />
          </label>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 12px',
              background: 'var(--bg-subtle)',
              borderRadius: 8,
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>Aprovar notificações de alta confiança</div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                Pula a fila "Para Revisar" quando a confiança for ≥ 90%
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoApprove}
              className={`toggle ${autoApprove ? 'on' : ''}`}
              onClick={() => setAutoApprove((v) => !v)}
            >
              <span className="toggle-knob" />
            </button>
          </div>
          <div>
            <button type="submit" className="btn btn-primary">
              Salvar Parâmetros
            </button>
          </div>
        </form>

        <div className="surface stack-sm">
          <h2 className="surface-title">Resetar Números & Backup</h2>
          <p className="surface-caption">
            Zere completamente todos os números para começar com seus gastos reais (sua chave do
            Google Gemini permanece salva).
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={() => void handleExportJson()}>
              <Download size={15} />
              Exportar Backup JSON
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void handleExportCsv()}>
              <Download size={15} />
              Exportar Extrato CSV
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => importRef.current?.click()}
            >
              <Upload size={15} />
              Importar Backup JSON
            </button>
          </div>
          <input
            ref={importRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={(e) => void handleImportJson(e)}
          />

          <div
            style={{
              marginTop: 12,
              paddingTop: 14,
              borderTop: '1px solid var(--border-hairline)',
              display: 'flex',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <button type="button" className="btn btn-subtle" onClick={() => void handleResetDemo()}>
              <RotateCcw size={15} />
              Restaurar Dados Demo
            </button>
            {!confirmClearAll ? (
              <button
                id="settings-btn-zero-all"
                type="button"
                className="btn btn-danger"
                onClick={() => setConfirmClearAll(true)}
              >
                <Trash2 size={15} />
                Zerar Todos os Números
              </button>
            ) : (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setConfirmClearAll(false)}
                >
                  Cancelar
                </button>
                <button
                  id="settings-btn-confirm-zero-all"
                  type="button"
                  className="btn btn-danger btn-sm"
                  style={{ background: 'var(--expense)', color: '#fff' }}
                  onClick={() => void handleStartFresh()}
                >
                  Confirmar: Zerar Tudo p/ R$ 0,00
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="grid-2">
        <div className="surface stack-sm">
          <h2 className="surface-title">Orçamentos Mensais por Categoria</h2>
          <div className="stack-sm">
            {budgets.map((b) => (
              <div
                key={b.id}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
              >
                <span style={{ fontSize: 13, fontWeight: 500 }}>{b.category}</span>
                <input
                  type="number"
                  className="input mono"
                  style={{ width: 130, textAlign: 'right', padding: '6px 9px' }}
                  defaultValue={b.monthlyLimit}
                  onBlur={(e) => {
                    void updateBudgetLimit(b.id, e.target.value);
                    onNotify(`Meta de ${b.category} salva (${formatBRL(Number(e.target.value) || 0)}).`);
                  }}
                />
              </div>
            ))}
          </div>
        </div>

        <div className="surface stack-sm">
          <h2 className="surface-title">Memória de Categorias da IA ({learnings.length})</h2>
          <p className="surface-caption">
            Regras aprendidas automaticamente quando você ajusta um estabelecimento ou item de NF.
          </p>
          <div className="row-list">
            {learnings.map((l) => (
              <div key={l.id} className="row-item">
                <div>
                  <strong style={{ fontSize: 13 }}>{l.keyword}</strong>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    Escopo: {l.scope === 'product' ? 'Produto de NF' : 'Estabelecimento'} →{' '}
                    <strong>{l.category}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => void db.categoryLearnings.delete(l.id)}
                  title="Remover regra"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
