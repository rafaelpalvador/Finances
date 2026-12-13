import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Award, Search, Store, TrendingDown, TrendingUp } from 'lucide-react';
import { db } from '../db/database';
import {
  computePersonalInflation,
  type ProductPriceInsight,
} from '../services/analyticsService';
import {
  DEFAULT_EUR_RATES,
  formatMoney,
  type CurrencyCode,
} from '../services/currencyService';
import { formatShortDateBR } from '../utils/format';

export function InflationPage() {
  const items = useLiveQuery(() => db.receiptItems.toArray(), []) ?? [];
  const settings = useLiveQuery(() => db.settings.get('default'));
  const primaryCurrency: CurrencyCode = settings?.primaryCurrency ?? 'EUR';
  const eurRates = settings?.exchangeRatesToEur ?? DEFAULT_EUR_RATES;

  const [search, setSearch] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const summary = computePersonalInflation(items, primaryCurrency, eurRates);

  const filteredProducts = summary.products.filter((p) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      p.normalizedName.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q) ||
      p.cheapestStore.toLowerCase().includes(q)
    );
  });

  const selectedProduct: ProductPriceInsight | undefined =
    filteredProducts.find((p) => p.key === selectedKey) ??
    filteredProducts.find((p) => p.occurrences >= 2) ??
    filteredProducts[0];

  const winnerMarket = summary.marketDuel[0];

  return (
    <div className="stack-md">
      <header className="page-header">
        <div>
          <h1 className="page-title">Inflação Pessoal & Duelo de Mercados</h1>
          <p className="page-subtitle">
            Compare preços entre mercados e países (ex: Pingo Doce em EUR vs Biedronka em PLN)
            convertidos automaticamente para <strong>{primaryCurrency}</strong>.
          </p>
        </div>
      </header>

      <section className="grid-3">
        <div className="kpi-card">
          <div className="kpi-label">Inflação do Seu Carrinho ({primaryCurrency})</div>
          <div
            className={`kpi-value ${
              summary.overallInflationPct > 2 ? 'kpi-negative' : 'kpi-positive'
            }`}
          >
            {summary.overallInflationPct >= 0 ? '+' : ''}
            {summary.overallInflationPct.toFixed(1)}%
          </div>
          <div className="kpi-meta">
            Variação média ponderada em {summary.trackedProductsCount} produto(s) repetidos
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Mercado Mais Barato no Histórico</div>
          <div className="kpi-value" style={{ fontSize: 21 }}>
            {winnerMarket ? winnerMarket.storeName : '—'}
          </div>
          <div className="kpi-meta">
            {winnerMarket
              ? `Venceu em ${winnerMarket.wins} de ${winnerMarket.itemsCompared} itens (${
                  winnerMarket.avgBasketDiffPct <= 0
                    ? `${winnerMarket.avgBasketDiffPct.toFixed(1)}% mais barato`
                    : `+${winnerMarket.avgBasketDiffPct.toFixed(1)}%`
                })`
              : 'Escaneie 2 ou mais faturas para comparar mercados'}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Itens Auditados nas Faturas</div>
          <div className="kpi-value">{summary.totalItemsLogged}</div>
          <div className="kpi-meta">
            {summary.products.length} produtos únicos catalogados localmente
          </div>
        </div>
      </section>

      <section className="grid-asymmetric">
        <div className="surface stack-sm">
          <div className="surface-header" style={{ marginBottom: 4 }}>
            <div>
              <h2 className="surface-title">
                Evolução de Preço ({primaryCurrency}):{' '}
                {selectedProduct ? selectedProduct.normalizedName : 'Selecione um produto'}
              </h2>
              <p className="surface-caption">
                {selectedProduct
                  ? `Menor preço pago: ${formatMoney(selectedProduct.minPrice, primaryCurrency)} em ${selectedProduct.cheapestStore}`
                  : 'Clique em qualquer produto da tabela abaixo.'}
              </p>
            </div>
            {selectedProduct && selectedProduct.occurrences >= 2 && (
              <span
                className={`tag ${
                  selectedProduct.changePct > 0 ? 'tag-expense' : 'tag-brand'
                }`}
              >
                {selectedProduct.changePct >= 0 ? (
                  <TrendingUp size={12} />
                ) : (
                  <TrendingDown size={12} />
                )}
                {selectedProduct.changePct >= 0 ? '+' : ''}
                {selectedProduct.changePct.toFixed(1)}%
              </span>
            )}
          </div>

          {selectedProduct && selectedProduct.history.length > 0 ? (
            <PriceHistorySvg product={selectedProduct} currency={primaryCurrency} />
          ) : (
            <div style={{ padding: 28, textAlign: 'center', color: 'var(--ink-muted)' }}>
              Nenhum histórico disponível ainda.
            </div>
          )}
        </div>

        <div className="surface stack-sm">
          <div className="surface-header" style={{ marginBottom: 4 }}>
            <div>
              <h2 className="surface-title">Duelo de Mercados</h2>
              <p className="surface-caption">
                Comparação direta em {primaryCurrency} nos produtos repetidos entre lojas/países.
              </p>
            </div>
            <Store size={17} color="var(--brand)" />
          </div>

          <div className="row-list">
            {summary.marketDuel.length === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--ink-muted)', padding: '12px 0' }}>
                Envie faturas de diferentes mercados para comparar.
              </p>
            ) : (
              summary.marketDuel.map((m, idx) => (
                <div key={m.storeName} className="row-item">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      {idx === 0 && <Award size={15} color="var(--brand)" />}
                      <strong style={{ fontSize: 14 }}>{m.storeName}</strong>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                      Mais barato em {m.wins} de {m.itemsCompared} itens · Total:{' '}
                      {formatMoney(m.totalSpent, primaryCurrency)}
                    </div>
                  </div>
                  <span
                    className={`tag mono ${m.avgBasketDiffPct <= 0 ? 'tag-brand' : 'tag-expense'}`}
                  >
                    {m.avgBasketDiffPct <= 0 ? '' : '+'}
                    {m.avgBasketDiffPct.toFixed(1)}%
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      <section className="surface stack-sm">
        <div className="surface-header" style={{ marginBottom: 4 }}>
          <div>
            <h2 className="surface-title">Histórico de Preços por Produto ({primaryCurrency})</h2>
            <p className="surface-caption">
              Clique em uma linha para visualizar o gráfico de evolução entre lojas e países.
            </p>
          </div>
          <div style={{ position: 'relative', minWidth: 250 }}>
            <Search
              size={15}
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--ink-muted)',
              }}
            />
            <input
              className="input"
              style={{ paddingLeft: 32 }}
              placeholder="Buscar café, leite, azeite..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Produto</th>
                <th>Categoria</th>
                <th className="text-right">Menor Preço</th>
                <th className="text-right">Último Preço</th>
                <th className="text-right">Variação</th>
                <th>Onde Saiu Mais Barato</th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.map((p) => {
                const isSelected = selectedProduct?.key === p.key;
                const latestHist = p.history[p.history.length - 1];
                return (
                  <tr
                    key={p.key}
                    onClick={() => setSelectedKey(p.key)}
                    style={{
                      cursor: 'pointer',
                      background: isSelected ? 'var(--brand-soft)' : undefined,
                    }}
                  >
                    <td>
                      <div style={{ fontWeight: 600 }}>{p.normalizedName}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        {p.occurrences} compra(s) · último em {formatShortDateBR(p.latestDate)}
                      </div>
                    </td>
                    <td>
                      <span className="tag">{p.category}</span>
                    </td>
                    <td className="text-right mono" style={{ color: 'var(--brand)', fontWeight: 600 }}>
                      {formatMoney(p.minPrice, primaryCurrency)}/{p.unit.toLowerCase()}
                    </td>
                    <td className="text-right mono" style={{ fontWeight: 700 }}>
                      <div>
                        {formatMoney(p.latestPrice, primaryCurrency)}/{p.unit.toLowerCase()}
                      </div>
                      {latestHist && latestHist.originalCurrency !== primaryCurrency && (
                        <div style={{ fontSize: 10.5, fontWeight: 400, color: 'var(--ink-muted)' }}>
                          orig. {formatMoney(latestHist.originalPrice, latestHist.originalCurrency)}
                        </div>
                      )}
                    </td>
                    <td className="text-right">
                      {p.occurrences >= 2 ? (
                        <span
                          className={`tag mono ${
                            p.changePct > 1
                              ? 'tag-expense'
                              : p.changePct < -1
                                ? 'tag-brand'
                                : ''
                          }`}
                        >
                          {p.changePct >= 0 ? '+' : ''}
                          {p.changePct.toFixed(1)}%
                        </span>
                      ) : (
                        <span className="tag">1ª compra</span>
                      )}
                    </td>
                    <td style={{ fontSize: 12.5, fontWeight: 500 }}>{p.cheapestStore}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function PriceHistorySvg({
  product,
  currency,
}: {
  product: ProductPriceInsight;
  currency: CurrencyCode;
}) {
  const pts = product.history;
  const w = 540;
  const h = 210;
  const padLeft = 72;
  const plotLeft = padLeft + 36;
  const padRight = 38;
  const padTop = 34;
  const padBottom = 32;

  const prices = pts.map((p) => p.price);
  const minP = Math.min(...prices) * 0.92;
  const maxP = Math.max(...prices) * 1.08 || 1;
  const range = Math.max(0.1, maxP - minP);

  const coords = pts.map((p, idx) => {
    const x =
      pts.length === 1
        ? (plotLeft + (w - padRight)) / 2
        : plotLeft + (idx / (pts.length - 1)) * (w - plotLeft - padRight);
    const y = h - padBottom - ((p.price - minP) / range) * (h - padTop - padBottom);
    return { ...p, x, y };
  });

  const polyline = coords.map((c) => `${c.x},${c.y}`).join(' ');

  return (
    <div style={{ width: '100%', overflowX: 'auto' }}>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 'auto', minWidth: 380 }}>
        {[0, 0.5, 1].map((t) => {
          const y = h - padBottom - t * (h - padTop - padBottom);
          const val = minP + t * range;
          return (
            <g key={t}>
              <line
                x1={padLeft - 8}
                y1={y}
                x2={w - padRight + 8}
                y2={y}
                stroke="var(--border-hairline)"
                strokeDasharray="3 3"
              />
              <text
                x={padLeft - 14}
                y={y + 4}
                textAnchor="end"
                fontSize={10.5}
                fill="var(--ink-muted)"
                className="mono"
              >
                {formatMoney(val, currency)}
              </text>
            </g>
          );
        })}

        {coords.length >= 2 && (
          <polyline
            fill="none"
            stroke="var(--brand)"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polyline}
          />
        )}

        {coords.map((c, idx) => {
          const prevY = idx > 0 ? coords[idx - 1].y : c.y;
          const nextY = idx < coords.length - 1 ? coords[idx + 1].y : c.y;
          const isValley = c.y > prevY + 4 && c.y > nextY + 4;
          const labelY = isValley ? Math.min(h - padBottom - 4, c.y + 18) : c.y - 12;
          return (
            <g key={idx}>
              <circle
                cx={c.x}
                cy={c.y}
                r={5}
                fill="var(--brand)"
                stroke="var(--bg-surface)"
                strokeWidth={2}
              />
              <text
                x={c.x}
                y={labelY}
                textAnchor="middle"
                fontSize={11}
                fontWeight={700}
                fill="var(--ink-primary)"
                className="mono"
              >
                {formatMoney(c.price, currency)}
              </text>
              <text x={c.x} y={h - 8} textAnchor="middle" fontSize={10} fill="var(--ink-muted)">
                {formatShortDateBR(c.date)} · {c.store.split(' ')[0]} ({c.originalCurrency})
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
