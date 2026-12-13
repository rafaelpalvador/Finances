import { useState } from 'react';
import { CATEGORY_COLORS, type ExpenseCategory } from '../types/finance';
import { formatBRL } from '../utils/format';

interface SankeyNodeItem {
  label: string;
  amount: number;
  color: string;
}

interface SankeyChartProps {
  income: number;
  categories: { category: ExpenseCategory; spent: number }[];
  savingsOrRemaining: number;
}

export function SankeyChart({ income, categories, savingsOrRemaining }: SankeyChartProps) {
  const [hovered, setHovered] = useState<string | null>(null);

  const topCategories = categories.slice(0, 6);
  const othersAmount = categories.slice(6).reduce((s, c) => s + c.spent, 0);

  const targets: SankeyNodeItem[] = [
    ...topCategories.map((c) => ({
      label: c.category,
      amount: c.spent,
      color: CATEGORY_COLORS[c.category] ?? '#5E646E',
    })),
  ];

  if (othersAmount > 0) {
    targets.push({ label: 'Outras Categorias', amount: othersAmount, color: '#7A7F87' });
  }

  if (savingsOrRemaining > 0) {
    targets.push({
      label: 'Saldo Livre / Poupança',
      amount: savingsOrRemaining,
      color: '#0F6A4B',
    });
  }

  const rawTotalFlow = Math.max(
    income,
    targets.reduce((s, t) => s + t.amount, 0),
  );

  if (rawTotalFlow <= 0 || targets.length === 0) {
    return (
      <div
        style={{
          padding: '32px 16px',
          textAlign: 'center',
          color: 'var(--ink-muted)',
          background: 'var(--bg-subtle)',
          borderRadius: 12,
        }}
      >
        <p style={{ fontWeight: 600, color: 'var(--ink-primary)', marginBottom: 4 }}>
          Fluxo zerado — pronto para seus dados reais
        </p>
        <p style={{ fontSize: 12.5 }}>
          Envie uma foto de Nota Fiscal, capture uma notificação ou lance sua renda em Ajustes para
          visualizar o fluxo Sankey.
        </p>
      </div>
    );
  }

  const totalFlow = Math.max(rawTotalFlow, 1);

  const svgWidth = 650;
  const leftX = 14;
  const leftW = 14;
  const rightX = 368;
  const rightW = 12;
  const topPad = 18;
  const bottomPad = 18;
  const minSlotHeight = 36; // Guarantees two-line right-side labels never overlap
  const nodeGap = 8;

  // Compute proportional ribbon heights + guaranteed non-overlapping right-hand slots
  const baseTotalHeight = Math.max(260, targets.length * (minSlotHeight + nodeGap));
  const rawHeights = targets.map((t) => Math.max(6, (t.amount / totalFlow) * (baseTotalHeight * 0.62)));

  let rightCursor = topPad;
  const rightNodes = targets.map((t, idx) => {
    const ribbonH = rawHeights[idx];
    const slotH = Math.max(minSlotHeight, ribbonH);
    const ry0 = rightCursor + (slotH - ribbonH) / 2;
    const ry1 = ry0 + ribbonH;
    const labelCenterY = rightCursor + slotH / 2;
    rightCursor += slotH + nodeGap;
    return { ...t, ribbonH, ry0, ry1, labelCenterY };
  });

  const svgHeight = Math.max(260, rightCursor - nodeGap + bottomPad);
  const totalLeftRibbonH = rawHeights.reduce((a, b) => a + b, 0);
  const leftStartY = Math.max(topPad, (svgHeight - totalLeftRibbonH) / 2);

  let leftCursor = leftStartY;
  const flows = rightNodes.map((node) => {
    const ly0 = leftCursor;
    const ly1 = ly0 + node.ribbonH;
    leftCursor = ly1;

    const x0 = leftX + leftW;
    const x1 = rightX;
    const cx = (x0 + x1) / 2;

    const path = [
      `M ${x0} ${ly0}`,
      `C ${cx} ${ly0}, ${cx} ${node.ry0}, ${x1} ${node.ry0}`,
      `L ${x1} ${node.ry1}`,
      `C ${cx} ${node.ry1}, ${cx} ${ly1}, ${x0} ${ly1}`,
      'Z',
    ].join(' ');

    return {
      ...node,
      path,
      pct: (node.amount / totalFlow) * 100,
    };
  });

  const leftBarHeight = Math.max(28, leftCursor - leftStartY);

  return (
    <div style={{ width: '100%', overflowX: 'auto' }}>
      <svg
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        style={{ width: '100%', height: 'auto', minWidth: 480, display: 'block' }}
        role="img"
        aria-label="Fluxo de caixa Sankey mostrando destino da renda mensal"
      >
        {/* Source Bar (Renda Mensal) */}
        <rect
          x={leftX}
          y={leftStartY}
          width={leftW}
          height={leftBarHeight}
          rx={4}
          fill="#141619"
          opacity={0.86}
        />

        {/* Source Label placed cleanly above source bar */}
        <text
          x={leftX}
          y={Math.max(14, leftStartY - 22)}
          fontSize={11.5}
          fontWeight={700}
          fill="var(--ink-primary)"
        >
          Renda do Mês
        </text>
        <text
          x={leftX}
          y={Math.max(28, leftStartY - 8)}
          fontSize={12}
          fontWeight={600}
          fill="var(--ink-secondary)"
          className="mono"
        >
          {formatBRL(totalFlow)}
        </text>

        {/* Flows & Target Nodes */}
        {flows.map((f) => {
          const isHovered = hovered === f.label;
          const isDimmed = hovered !== null && !isHovered;
          return (
            <g
              key={f.label}
              onMouseEnter={() => setHovered(f.label)}
              onMouseLeave={() => setHovered(null)}
              style={{ cursor: 'pointer', transition: 'opacity 140ms ease' }}
              opacity={isDimmed ? 0.35 : 1}
            >
              <path d={f.path} fill={f.color} fillOpacity={isHovered ? 0.42 : 0.22} />
              <rect
                x={rightX}
                y={f.ry0}
                width={rightW}
                height={f.ribbonH}
                rx={3}
                fill={f.color}
              />
              <text
                x={rightX + rightW + 12}
                y={f.labelCenterY - 7}
                fontSize={12}
                fontWeight={600}
                fill="var(--ink-primary)"
                dominantBaseline="central"
              >
                {f.label}
              </text>
              <text
                x={rightX + rightW + 12}
                y={f.labelCenterY + 9}
                fontSize={11}
                fill="var(--ink-muted)"
                dominantBaseline="central"
              >
                {formatBRL(f.amount)} ({f.pct.toFixed(1)}%)
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
