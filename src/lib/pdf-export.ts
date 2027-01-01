/**
 * Gerador leve e 100% determinístico de arquivos PDF 1.4 válidos (sem dependências nativas),
 * compatível com Vercel Serverless Functions e leitura em Adobe Acrobat, Chrome, Safari e Preview.
 * Suporta caracteres PT-BR em codificação WinAnsiEncoding (ISO-8859-1).
 */

function escapePdfWinAnsi(input: string): string {
  const clean = input
    .replace(/\r?\n/g, ' ')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/•/g, '-')
    .replace(/→/g, '->');

  let out = '';
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    if (code === 0x28 || code === 0x29 || code === 0x5c) {
      out += '\\' + clean[i];
    } else if (code >= 32 && code <= 126) {
      out += clean[i];
    } else if (code >= 160 && code <= 255) {
      out += '\\' + code.toString(8).padStart(3, '0');
    } else {
      out += '?';
    }
  }
  return out;
}

function truncateText(s: string, maxChars: number): string {
  return s.length <= maxChars ? s : `${s.slice(0, Math.max(1, maxChars - 3))}...`;
}

export interface PdfReportOptions {
  title: string;
  subtitle: string;
  generatedAt: string;
  columns: Array<{ key: string; label: string; widthChars?: number }>;
  rows: Array<Record<string, unknown>>;
  footerNote?: string;
}

export function generateReportPdf(options: PdfReportOptions): Buffer {
  const pageWidth = 595; // A4 portrait pts
  const pageHeight = 842;
  const marginX = 36;
  const usableWidth = pageWidth - marginX * 2;
  const rowsPerPage = 38;

  const colCount = Math.max(1, options.columns.length);
  const colWidth = usableWidth / colCount;
  const defaultMaxChars = Math.max(10, Math.floor(colWidth / 4.8));

  const chunks: Array<Array<Record<string, unknown>>> = [];
  if (options.rows.length === 0) {
    chunks.push([]);
  } else {
    for (let i = 0; i < options.rows.length; i += rowsPerPage) {
      chunks.push(options.rows.slice(i, i + rowsPerPage));
    }
  }

  const pageStreams: string[] = chunks.map((pageRows, pageIdx) => {
    const ops: string[] = [];

    // Cabeçalho azul-marinho PROTEGE+
    ops.push('0.043 0.122 0.227 rg');
    ops.push(`0 ${pageHeight - 78} ${pageWidth} 78 re f`);

    // Marca e título
    ops.push('1 1 1 rg');
    ops.push('BT /F2 15 Tf 36 806 Td (PROTEGE+ - Relatorio Gerencial) Tj ET');
    ops.push('0.078 0.722 0.651 rg');
    ops.push(`BT /F2 11 Tf 36 786 Td (${escapePdfWinAnsi(truncateText(options.title, 78))}) Tj ET`);
    ops.push('0.82 0.87 0.93 rg');
    ops.push(
      `BT /F1 8.5 Tf 36 772 Td (${escapePdfWinAnsi(truncateText(`${options.subtitle} | Emitido em ${options.generatedAt}`, 105))}) Tj ET`
    );

    // Cabeçalho da tabela
    let y = pageHeight - 104;
    ops.push('0.945 0.961 0.976 rg');
    ops.push(`${marginX} ${y - 6} ${usableWidth} 20 re f`);
    ops.push('0.043 0.122 0.227 rg');
    options.columns.forEach((col, cIdx) => {
      const x = marginX + cIdx * colWidth + 4;
      const text = escapePdfWinAnsi(truncateText(col.label, col.widthChars || defaultMaxChars));
      ops.push(`BT /F2 8 Tf ${x.toFixed(1)} ${y} Td (${text}) Tj ET`);
    });

    y -= 20;

    if (pageRows.length === 0) {
      ops.push('0.35 0.42 0.50 rg');
      ops.push(`BT /F1 9.5 Tf ${marginX + 4} ${y} Td (${escapePdfWinAnsi('Nenhum registro encontrado para os filtros aplicados.')}) Tj ET`);
    } else {
      pageRows.forEach((row, rIdx) => {
        if (rIdx % 2 === 1) {
          ops.push('0.975 0.982 0.990 rg');
          ops.push(`${marginX} ${y - 4} ${usableWidth} 16 re f`);
        }
        ops.push('0.12 0.16 0.24 rg');
        options.columns.forEach((col, cIdx) => {
          const x = marginX + cIdx * colWidth + 4;
          const raw = row[col.key];
          const str = raw === null || raw === undefined ? '-' : String(raw);
          const text = escapePdfWinAnsi(truncateText(str, col.widthChars || defaultMaxChars));
          ops.push(`BT /F1 7.8 Tf ${x.toFixed(1)} ${y} Td (${text}) Tj ET`);
        });
        y -= 16;
      });
    }

    // Linha e rodapé
    ops.push('0.85 0.88 0.92 RG 0.5 w');
    ops.push(`${marginX} 44 m ${pageWidth - marginX} 44 l S`);
    ops.push('0.40 0.46 0.54 rg');
    const footer =
      options.footerNote ||
      'PROTEGE+ Plataforma de Seguros, Consorcios e Solucoes Financeiras | Dados reais consultados do PostgreSQL';
    ops.push(`BT /F1 7.5 Tf ${marginX} 30 Td (${escapePdfWinAnsi(truncateText(footer, 95))}) Tj ET`);
    ops.push(
      `BT /F2 7.5 Tf ${pageWidth - 96} 30 Td (Pagina ${pageIdx + 1}/${chunks.length}) Tj ET`
    );

    return ops.join('\n');
  });

  // Montar objetos PDF:
  // 1 = Catalog, 2 = Pages, 3 = Font Helvetica, 4 = Font Helvetica-Bold
  // Para cada página k: (5 + 2k) = Page, (6 + 2k) = Content Stream
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  for (let i = 0; i < pageStreams.length; i++) {
    pageObjNums.push(5 + i * 2);
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj`
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj');

  pageStreams.forEach((stream, i) => {
    const pageNum = 5 + i * 2;
    const contentNum = 6 + i * 2;
    const streamBytes = Buffer.byteLength(stream, 'latin1');
    objects.push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj`
    );
    objects.push(`${contentNum} 0 obj\n<< /Length ${streamBytes} >>\nstream\n${stream}\nendstream\nendobj`);
  });

  let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${obj}\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}

export function generateReportCsv(
  columns: Array<{ key: string; label: string }>,
  rows: Array<Record<string, unknown>>
): string {
  const escapeCsv = (val: unknown): string => {
    const s = val === null || val === undefined ? '' : String(val);
    if (/[",;\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const header = columns.map((c) => escapeCsv(c.label)).join(';');
  const lines = rows.map((row) => columns.map((c) => escapeCsv(row[c.key])).join(';'));
  // BOM UTF-8 para abrir com acentuação perfeita no Excel PT-BR
  return '\uFEFF' + [header, ...lines].join('\r\n');
}

export function generateContractDocumentPdf(options: {
  title: string;
  contractCode: string;
  versionNumber: number;
  documentSha256: string;
  generatedAt: string;
  paragraphs: string[];
  acceptanceSummary?: string | null;
}): Buffer {
  const pageWidth = 595;
  const pageHeight = 842;
  const marginX = 40;
  const maxCharsPerLine = 94;

  const wrappedLines: Array<{ text: string; bold?: boolean }> = [];
  for (const para of options.paragraphs) {
    const isHeading = para.startsWith('CLÁUSULA ') || para.startsWith('TÍTULO:') || para.startsWith('AVISO ');
    const words = para.replace(/\s+/g, ' ').trim().split(' ');
    let current = '';
    for (const w of words) {
      const candidate = current ? `${current} ${w}` : w;
      if (candidate.length > maxCharsPerLine && current) {
        wrappedLines.push({ text: current, bold: isHeading && wrappedLines.length === 0 });
        current = w;
      } else {
        current = candidate;
      }
    }
    if (current) wrappedLines.push({ text: current, bold: isHeading && current.startsWith('TÍTULO:') });
    wrappedLines.push({ text: '' });
  }

  if (options.acceptanceSummary) {
    wrappedLines.push({ text: '--- EVIDENCIA DE ACEITE ELETRONICO ---', bold: true });
    const parts = options.acceptanceSummary.split('\n');
    for (const p of parts) wrappedLines.push({ text: p });
  }

  const linesPerPage = 52;
  const pages: Array<Array<{ text: string; bold?: boolean }>> = [];
  for (let i = 0; i < Math.max(1, wrappedLines.length); i += linesPerPage) {
    pages.push(wrappedLines.slice(i, i + linesPerPage));
  }

  const pageStreams = pages.map((pageLines, idx) => {
    const ops: string[] = [];
    ops.push('0.043 0.122 0.227 rg');
    ops.push(`0 ${pageHeight - 76} ${pageWidth} 76 re f`);
    ops.push('1 1 1 rg');
    ops.push(`BT /F2 13 Tf ${marginX} 806 Td (${escapePdfWinAnsi(truncateText(`PROTEGE+ - ${options.contractCode} (v${options.versionNumber})`, 76))}) Tj ET`);
    ops.push('0.078 0.722 0.651 rg');
    ops.push(`BT /F2 9.5 Tf ${marginX} 788 Td (${escapePdfWinAnsi(truncateText(options.title, 86))}) Tj ET`);
    ops.push('0.82 0.87 0.93 rg');
    ops.push(`BT /F1 7.8 Tf ${marginX} 773 Td (${escapePdfWinAnsi(`SHA-256: ${options.documentSha256.slice(0, 48)}... | Emitido em ${options.generatedAt}`)}) Tj ET`);

    let y = pageHeight - 98;
    for (const line of pageLines) {
      if (line.text) {
        const font = line.bold ? '/F2' : '/F1';
        ops.push('0.10 0.14 0.22 rg');
        ops.push(`BT ${font} 8.4 Tf ${marginX} ${y} Td (${escapePdfWinAnsi(truncateText(line.text, 98))}) Tj ET`);
      }
      y -= 12.6;
    }

    ops.push('0.85 0.88 0.92 RG 0.5 w');
    ops.push(`${marginX} 42 m ${pageWidth - marginX} 42 l S`);
    ops.push('0.40 0.46 0.54 rg');
    ops.push(`BT /F1 7.2 Tf ${marginX} 28 Td (${escapePdfWinAnsi(`Hash integral SHA-256: ${options.documentSha256}`)}) Tj ET`);
    ops.push(`BT /F2 7.5 Tf ${pageWidth - 96} 28 Td (Pagina ${idx + 1}/${pages.length}) Tj ET`);
    return ops.join('\n');
  });

  const objects: string[] = [];
  const pageObjNums = pageStreams.map((_, i) => 5 + i * 2);
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj');
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj`);
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj');

  pageStreams.forEach((stream, i) => {
    const pageNum = 5 + i * 2;
    const contentNum = 6 + i * 2;
    const streamBytes = Buffer.byteLength(stream, 'latin1');
    objects.push(`${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj`);
    objects.push(`${contentNum} 0 obj\n<< /Length ${streamBytes} >>\nstream\n${stream}\nendstream\nendobj`);
  });

  let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

