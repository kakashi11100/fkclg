/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { CellBorderSpec, GridSheetSpec, SpecCell, SpecRow } from '../../services/reportLayoutSpec';

interface PrintSheetPreviewProps {
  spec: GridSheetSpec;
}

function getBorderClasses(border?: CellBorderSpec): string {
  if (!border) return '';
  const classes: string[] = [];
  if (border.top) classes.push('border-t border-t-black');
  if (border.right) classes.push('border-r border-r-black');
  if (border.bottom) classes.push('border-b border-b-black');
  if (border.left) classes.push('border-l border-l-black');
  return classes.join(' ');
}

function getTextSizeClass(size?: number): string {
  if (!size) return 'text-[11px]';
  if (size >= 12.5) return 'text-[15px] leading-tight';
  if (size >= 11) return 'text-[13px] leading-tight';
  if (size >= 10) return 'text-[11.5px] leading-snug';
  if (size >= 9) return 'text-[10.5px] leading-snug';
  return 'text-[10px] leading-snug';
}

function getAlignClass(align?: SpecCell['align']): string {
  if (align === 'left') return 'text-left';
  if (align === 'right') return 'text-right';
  return 'text-center';
}

function getValignClass(valign?: SpecCell['valign']): string {
  if (valign === 'top') return 'align-top';
  if (valign === 'bottom') return 'align-bottom';
  return 'align-middle';
}

export const PrintSheetPreview: React.FC<PrintSheetPreviewProps> = ({ spec }) => {
  const rowMap = new Map<number, SpecRow>();
  let maxRow = 1;
  spec.rows.forEach((r) => {
    rowMap.set(r.rowIndex, r);
    if (r.rowIndex > maxRow) maxRow = r.rowIndex;
  });

  // Build merge lookup structures
  const anchorMap = new Map<
    string,
    { colSpan: number; rowSpan: number; endRow: number; endCol: number }
  >();
  const skipSet = new Set<string>();

  for (const m of spec.merges) {
    anchorMap.set(`${m.startRow}:${m.startCol}`, {
      colSpan: m.endCol - m.startCol + 1,
      rowSpan: m.endRow - m.startRow + 1,
      endRow: m.endRow,
      endCol: m.endCol,
    });
    for (let r = m.startRow; r <= m.endRow; r++) {
      for (let c = m.startCol; c <= m.endCol; c++) {
        if (r !== m.startRow || c !== m.startCol) {
          skipSet.add(`${r}:${c}`);
        }
      }
    }
  }

  // Parse printTitleRows if present (e.g. "5:6") for repeating headers after page breaks
  let repeatRowsRange: [number, number] | null = null;
  if (spec.printTitleRows) {
    const parts = spec.printTitleRows.split(':').map((n) => parseInt(n, 10));
    if (parts.length === 2 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
      repeatRowsRange = [parts[0], parts[1]];
    }
  }

  const pageBreakSet = new Set(spec.pageBreaks || []);

  const renderTableRow = (rowIndex: number, keyPrefix = 'r') => {
    const rowSpec = rowMap.get(rowIndex);
    const hasAnyCell = rowSpec && Object.keys(rowSpec.cells).length > 0;
    const isSpacer = !hasAnyCell && rowSpec?.height && rowSpec.height <= 12;

    if (!hasAnyCell) {
      return (
        <tr key={`${keyPrefix}-${rowIndex}`} className={isSpacer ? 'h-2.5' : 'h-5'}>
          <td colSpan={spec.numCols} />
        </tr>
      );
    }

    const cells: React.ReactNode[] = [];
    for (let c = 1; c <= spec.numCols; c++) {
      const key = `${rowIndex}:${c}`;
      if (skipSet.has(key)) continue;

      const mergeInfo = anchorMap.get(key);
      const cellSpec = rowSpec?.cells[c];

      // Derive effective outer border across merged rectangle if applicable
      let effectiveBorder: CellBorderSpec | undefined = cellSpec?.border;
      if (mergeInfo) {
        const endRowSpec = rowMap.get(mergeInfo.endRow);
        const rightCorner = rowSpec?.cells[mergeInfo.endCol];
        const bottomCorner = endRowSpec?.cells[c];
        effectiveBorder = {
          top: Boolean(cellSpec?.border?.top),
          left: Boolean(cellSpec?.border?.left),
          right: Boolean(rightCorner?.border?.right || cellSpec?.border?.right),
          bottom: Boolean(bottomCorner?.border?.bottom || cellSpec?.border?.bottom),
        };
      }

      const displayVal =
        cellSpec && cellSpec.value !== undefined && cellSpec.value !== null
          ? String(cellSpec.value)
          : '';

      const cellClasses = [
        'px-1.5 py-1 text-black bg-white whitespace-pre-line',
        getBorderClasses(effectiveBorder),
        getTextSizeClass(cellSpec?.fontSize),
        getAlignClass(cellSpec?.align),
        getValignClass(cellSpec?.valign),
        cellSpec?.bold ? 'font-bold' : 'font-normal',
        cellSpec?.italic ? 'italic' : '',
        cellSpec?.wrapText ? 'break-words' : '',
      ]
        .filter(Boolean)
        .join(' ');

      cells.push(
        <td
          key={`${keyPrefix}-${rowIndex}-${c}`}
          colSpan={mergeInfo && mergeInfo.colSpan > 1 ? mergeInfo.colSpan : undefined}
          rowSpan={mergeInfo && mergeInfo.rowSpan > 1 ? mergeInfo.rowSpan : undefined}
          className={cellClasses}
        >
          {displayVal || '\u00A0'}
        </td>
      );
    }

    return <tr key={`${keyPrefix}-${rowIndex}`}>{cells}</tr>;
  };

  const paperWidthClass =
    spec.orientation === 'landscape' ? 'min-w-[960px] w-full' : 'min-w-[680px] max-w-[820px] mx-auto w-full';

  const renderedRows: React.ReactNode[] = [];
  for (let r = 1; r <= maxRow; r++) {
    renderedRows.push(renderTableRow(r, 'main'));

    if (pageBreakSet.has(r)) {
      renderedRows.push(
        <tr key={`pb-${r}`}>
          <td colSpan={spec.numCols} className="py-3">
            <div className="border-t border-dashed border-neutral-400 text-center">
              <span className="inline-block -mt-2.5 bg-white px-2 text-[9px] uppercase tracking-wider text-neutral-500 font-semibold">
                Page Break
              </span>
            </div>
          </td>
        </tr>
      );

      if (repeatRowsRange) {
        for (let hr = repeatRowsRange[0]; hr <= repeatRowsRange[1]; hr++) {
          renderedRows.push(renderTableRow(hr, `rep-${r}`));
        }
      }
    }
  }

  return (
    <div className="bg-neutral-100 dark:bg-neutral-900 p-4 rounded-lg overflow-x-auto">
      <div className={`bg-white text-black p-6 border border-neutral-300 shadow-xs ${paperWidthClass}`}>
        <table className="w-full border-collapse font-sans text-black">
          <tbody>{renderedRows}</tbody>
        </table>
      </div>
    </div>
  );
};
