import {PDFDocument, StandardFonts, rgb} from 'pdf-lib';

function sanitizeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function buildCsvDocument(headers: string[], rows: Array<Array<unknown>>): string {
  const headerLine = headers.map(sanitizeCsvCell).join(',');
  const dataLines = rows.map((row) => row.map(sanitizeCsvCell).join(','));
  return [headerLine, ...dataLines].join('\r\n') + '\r\n';
}

function wrapText(text: string, maxChars: number): string[] {
  const words = String(text || '').replace(/[^\x20-\x7E]/g, ' ').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if (!line) {
      line = w;
    } else if (line.length + 1 + w.length <= maxChars) {
      line += ` ${w}`;
    } else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [''];
}

export async function buildStructuredPdfReport(input: {
  title: string;
  subtitle: string;
  verificationLabel: string;
  sections: Array<{heading: string; lines: string[]}>;
}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 48;

  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ensureSpace = (needed: number) => {
    if (y - needed < margin) {
      page = pdf.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  page.drawText('VOLUNTEERLY', {
    x: margin,
    y,
    size: 10,
    font: fontBold,
    color: rgb(0.29, 0.49, 0.35),
  });
  y -= 22;

  for (const line of wrapText(input.title, 62)) {
    page.drawText(line, {x: margin, y, size: 17, font: fontBold, color: rgb(0.11, 0.12, 0.11)});
    y -= 22;
  }

  for (const line of wrapText(input.subtitle, 85)) {
    page.drawText(line, {x: margin, y, size: 10.5, font, color: rgb(0.36, 0.38, 0.36)});
    y -= 15;
  }

  y -= 4;
  page.drawText(`Classification: ${input.verificationLabel.replace(/[^\x20-\x7E]/g, ' ')}`, {
    x: margin,
    y,
    size: 9.5,
    font: fontBold,
    color: rgb(0.18, 0.36, 0.24),
  });
  y -= 10;
  page.drawLine({
    start: {x: margin, y},
    end: {x: pageWidth - margin, y},
    thickness: 1,
    color: rgb(0.88, 0.88, 0.86),
  });
  y -= 22;

  for (const section of input.sections) {
    ensureSpace(36);
    page.drawText(section.heading.replace(/[^\x20-\x7E]/g, ' '), {
      x: margin,
      y,
      size: 12,
      font: fontBold,
      color: rgb(0.11, 0.12, 0.11),
    });
    y -= 17;

    const lines = section.lines.length > 0 ? section.lines : ['No records available for this section.'];
    for (const rawLine of lines) {
      for (const wrapped of wrapText(rawLine, 92)) {
        ensureSpace(15);
        page.drawText(wrapped, {
          x: margin + 6,
          y,
          size: 9.5,
          font,
          color: rgb(0.22, 0.24, 0.22),
        });
        y -= 13.5;
      }
    }
    y -= 12;
  }

  ensureSpace(20);
  page.drawText(`Generated on ${new Date().toISOString()} UTC`, {
    x: margin,
    y: margin - 14,
    size: 8,
    font,
    color: rgb(0.5, 0.52, 0.5),
  });

  return pdf.save();
}
