import mongoose from 'mongoose';
import {PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts} from 'pdf-lib';
import {env} from '../config/env.ts';
import {Certificate, type ICertificate} from '../models/Certificate.ts';
import {roundCredits} from '../utils/creditCalculator.ts';
import {verifyCertificateHashIntegrity} from './certificateService.ts';

function createPdfServiceError(
  message: string,
  statusCode = 400
): Error & {statusCode: number} {
  const err = new Error(message) as Error & {statusCode: number};
  err.statusCode = statusCode;
  return err;
}

const A4_LANDSCAPE_WIDTH = 841.89;
const A4_LANDSCAPE_HEIGHT = 595.28;

const COLOR_BG = rgb(0.988, 0.992, 0.984);
const COLOR_CARD = rgb(1, 1, 1);
const COLOR_EMERALD_DARK = rgb(0.059, 0.239, 0.18);
const COLOR_EMERALD_ACCENT = rgb(0.086, 0.396, 0.286);
const COLOR_GOLD = rgb(0.722, 0.576, 0.259);
const COLOR_TEXT_PRIMARY = rgb(0.059, 0.09, 0.165);
const COLOR_TEXT_SECONDARY = rgb(0.278, 0.333, 0.412);
const COLOR_TEXT_MUTED = rgb(0.451, 0.502, 0.588);
const COLOR_BORDER_LIGHT = rgb(0.847, 0.886, 0.863);
const COLOR_BADGE_BG = rgb(0.937, 0.973, 0.953);

/**
 * Sanitizes untrusted text before rendering into a PDF standard font.
 * Removes control characters, line breaks, zero-width/bidi override characters,
 * normalizes diacritics into WinAnsi-safe glyphs, collapses whitespace, and caps length.
 */
export function sanitizeCertificatePdfText(
  value: unknown,
  fallback = '',
  maxLength = 240
): string {
  if (typeof value !== 'string') {
    return fallback;
  }

  const cleaned = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    // Replace ASCII/Unicode control chars, bidi overrides, and zero-width chars with spaces
    .replace(
      /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F]/g,
      ' '
    )
    // Restrict strictly to WinAnsi printable characters
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return fallback;
  }

  if (cleaned.length <= maxLength) {
    return cleaned;
  }

  const sliceLen = Math.max(1, maxLength - 3);
  return `${cleaned.slice(0, sliceLen).trimEnd()}...`;
}

/**
 * Normalizes a certificate code for use in a Content-Disposition filename,
 * preventing path traversal, header injection, and unsafe characters.
 */
export function sanitizeCertificateFilename(certificateCode: unknown): string {
  const raw = typeof certificateCode === 'string' ? certificateCode : '';
  const safeToken = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);

  return `volunteerly-certificate-${safeToken || 'RECORD'}.pdf`;
}

export function buildCertificatePdfHeaders(
  certificateCode: string,
  byteLength?: number
): Record<string, string> {
  const filename = sanitizeCertificateFilename(certificateCode);
  const headers: Record<string, string> = {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  };

  if (typeof byteLength === 'number' && Number.isFinite(byteLength) && byteLength >= 0) {
    headers['Content-Length'] = String(byteLength);
  }

  return headers;
}

export function formatCertificateDate(dateValue: Date | string): string {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) {
    throw createPdfServiceError('Certificate contains an invalid date field.', 400);
  }
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC',
  }).format(date);
}

function formatEventDateRange(startDate: Date | string, endDate: Date | string): string {
  const startStr = formatCertificateDate(startDate);
  const endStr = formatCertificateDate(endDate);
  return startStr === endStr ? startStr : `${startStr} - ${endStr}`;
}

function formatNumberDisplay(value: number): string {
  const rounded = roundCredits(Number(value));
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, '');
}

function fitFontSize(
  font: PDFFont,
  text: string,
  maxWidth: number,
  preferredSize: number,
  minSize = 10
): number {
  let size = preferredSize;
  while (size > minSize && font.widthOfTextAtSize(text, size) > maxWidth) {
    size -= 0.5;
  }
  return size;
}

function wrapTextLines(
  font: PDFFont,
  text: string,
  fontSize: number,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(' ').filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length === maxLines) {
          return truncateLastLine(font, lines, fontSize, maxWidth);
        }
        current = word;
      } else {
        // Single long token exceeds maxWidth: hard-break cleanly
        let chunk = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, fontSize) <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) {
              lines.push(chunk);
              if (lines.length === maxLines) {
                return truncateLastLine(font, lines, fontSize, maxWidth);
              }
            }
            chunk = ch;
          }
        }
        current = chunk;
      }
    }
  }

  if (current) {
    lines.push(current);
  }

  if (lines.length > maxLines) {
    return truncateLastLine(font, lines.slice(0, maxLines), fontSize, maxWidth);
  }

  return lines;
}

function truncateLastLine(
  font: PDFFont,
  lines: string[],
  fontSize: number,
  maxWidth: number
): string[] {
  if (lines.length === 0) return lines;
  const copy = [...lines];
  let last = copy[copy.length - 1];
  while (last.length > 3 && font.widthOfTextAtSize(`${last}...`, fontSize) > maxWidth) {
    last = last.slice(0, -1).trimEnd();
  }
  copy[copy.length - 1] = `${last}...`;
  return copy;
}

function drawCenteredText(
  page: PDFPage,
  text: string,
  y: number,
  font: PDFFont,
  fontSize: number,
  color: ReturnType<typeof rgb>,
  pageWidth = A4_LANDSCAPE_WIDTH
): void {
  const textWidth = font.widthOfTextAtSize(text, fontSize);
  page.drawText(text, {
    x: (pageWidth - textWidth) / 2,
    y,
    size: fontSize,
    font,
    color,
  });
}

export type CertificatePdfSource = Pick<
  ICertificate,
  | 'certificateCode'
  | 'eventId'
  | 'studentUserId'
  | 'ngoUserId'
  | 'attendanceId'
  | 'registrationId'
  | 'studentPlatformId'
  | 'ngoPlatformId'
  | 'studentName'
  | 'ngoName'
  | 'eventTitle'
  | 'eventStartDate'
  | 'eventEndDate'
  | 'hoursServed'
  | 'creditsEarned'
  | 'issuedAt'
  | 'verificationHash'
  | 'status'
> &
  Partial<Pick<ICertificate, 'signatoryName' | 'signatoryDesignation'>>;

export interface GeneratedCertificatePdf {
  buffer: Uint8Array;
  filename: string;
  headers: Record<string, string>;
  certificateCode: string;
}

export interface GenerateCertificatePdfOptions {
  appUrl?: string;
}

export async function generateCertificatePdfBuffer(
  certificate: CertificatePdfSource,
  options: GenerateCertificatePdfOptions = {}
): Promise<GeneratedCertificatePdf> {
  if (!certificate || typeof certificate !== 'object') {
    throw createPdfServiceError('Valid persisted certificate record is required.', 400);
  }

  if (certificate.status === 'revoked') {
    throw createPdfServiceError(
      'Cannot generate PDF for a revoked certificate.',
      409
    );
  }

  if (certificate.status !== 'issued') {
    throw createPdfServiceError(
      `Cannot generate PDF for certificate in '${String(certificate.status || 'unknown')}' status.`,
      400
    );
  }

  const certificateCode = sanitizeCertificatePdfText(
    certificate.certificateCode,
    '',
    64
  ).toUpperCase();
  if (!certificateCode || !/^VOL-CERT-\d{4}-\d{6}$/.test(certificateCode)) {
    throw createPdfServiceError('Invalid certificate code format.', 400);
  }

  if (
    !Number.isFinite(Number(certificate.hoursServed)) ||
    Number(certificate.hoursServed) <= 0 ||
    !Number.isFinite(Number(certificate.creditsEarned)) ||
    Number(certificate.creditsEarned) <= 0
  ) {
    throw createPdfServiceError(
      'Certificate requires positive verified hours and earned credits.',
      400
    );
  }

  const issuedDate = new Date(certificate.issuedAt);
  if (Number.isNaN(issuedDate.getTime())) {
    throw createPdfServiceError('Certificate issuedAt date is invalid.', 400);
  }

  // Verify cryptographic signature of persisted snapshot before rendering official PDF
  if (!verifyCertificateHashIntegrity(certificate)) {
    throw createPdfServiceError(
      'Certificate integrity verification failed. Cannot generate PDF from an unverified or tampered record.',
      422
    );
  }

  const studentName = sanitizeCertificatePdfText(
    certificate.studentName,
    '',
    120
  );
  const studentPlatformId = sanitizeCertificatePdfText(
    certificate.studentPlatformId,
    'VERIFIED-STUDENT',
    60
  );
  const ngoName = sanitizeCertificatePdfText(certificate.ngoName, '', 160);
  const ngoPlatformId = sanitizeCertificatePdfText(
    certificate.ngoPlatformId,
    '',
    60
  );
  const signatoryName = sanitizeCertificatePdfText(
    certificate.signatoryName,
    '',
    120
  );
  const signatoryDesignation = sanitizeCertificatePdfText(
    certificate.signatoryDesignation,
    '',
    120
  );
  const eventTitle = sanitizeCertificatePdfText(certificate.eventTitle, '', 180);

  if (!studentName || !ngoName || !eventTitle) {
    throw createPdfServiceError(
      'Certificate snapshot is missing required participant or event metadata.',
      400
    );
  }

  const eventDatesText = sanitizeCertificatePdfText(
    formatEventDateRange(certificate.eventStartDate, certificate.eventEndDate),
    '',
    80
  );
  const issueDateText = sanitizeCertificatePdfText(
    formatCertificateDate(issuedDate),
    '',
    40
  );
  const hoursText = `${formatNumberDisplay(certificate.hoursServed)} hrs`;
  const creditsText = `${formatNumberDisplay(certificate.creditsEarned)} credits`;

  const baseAppUrl = sanitizeCertificatePdfText(
    options.appUrl || env.appUrl || 'http://localhost:3000',
    'http://localhost:3000',
    200
  ).replace(/\/+$/, '');
  const verificationUrl = sanitizeCertificatePdfText(
    `${baseAppUrl}/verify/${encodeURIComponent(certificateCode)}`,
    '',
    260
  );
  const fingerprint = sanitizeCertificatePdfText(
    certificate.verificationHash.slice(0, 16).toUpperCase(),
    '',
    32
  );

  // Build deterministic PDF document pinned to certificate.issuedAt
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`VOLUNTEERLY Certificate - ${certificateCode}`, {
    showInWindowTitleBar: true,
  });
  pdfDoc.setAuthor(ngoName);
  pdfDoc.setSubject(`Verified Volunteer Service Certificate for ${studentName}`);
  pdfDoc.setCreator('VOLUNTEERLY');
  pdfDoc.setProducer('VOLUNTEERLY Certificate PDF Engine');
  pdfDoc.setKeywords([
    'VOLUNTEERLY',
    'Volunteer Certificate',
    certificateCode,
    studentPlatformId,
  ]);
  pdfDoc.setCreationDate(issuedDate);
  pdfDoc.setModificationDate(issuedDate);

  const page = pdfDoc.addPage([A4_LANDSCAPE_WIDTH, A4_LANDSCAPE_HEIGHT]);
  const fontSerifBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const fontSerifItalic = await pdfDoc.embedFont(StandardFonts.TimesRomanItalic);
  const fontSans = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontSansBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Page background & layered institutional certificate frames
  page.drawRectangle({
    x: 0,
    y: 0,
    width: A4_LANDSCAPE_WIDTH,
    height: A4_LANDSCAPE_HEIGHT,
    color: COLOR_BG,
  });

  page.drawRectangle({
    x: 24,
    y: 24,
    width: A4_LANDSCAPE_WIDTH - 48,
    height: A4_LANDSCAPE_HEIGHT - 48,
    color: COLOR_CARD,
    borderColor: COLOR_EMERALD_DARK,
    borderWidth: 2.5,
  });

  page.drawRectangle({
    x: 34,
    y: 34,
    width: A4_LANDSCAPE_WIDTH - 68,
    height: A4_LANDSCAPE_HEIGHT - 68,
    borderColor: COLOR_GOLD,
    borderWidth: 1,
  });

  // Top header accent bar inside border
  page.drawRectangle({
    x: 35,
    y: A4_LANDSCAPE_HEIGHT - 44,
    width: A4_LANDSCAPE_WIDTH - 70,
    height: 9,
    color: COLOR_EMERALD_DARK,
  });

  // Brand lockup (top left)
  page.drawText('VOLUNTEERLY', {
    x: 64,
    y: A4_LANDSCAPE_HEIGHT - 88,
    size: 20,
    font: fontSansBold,
    color: COLOR_EMERALD_DARK,
  });
  page.drawText('VERIFIED STUDENT VOLUNTEER & NGO PLATFORM', {
    x: 64,
    y: A4_LANDSCAPE_HEIGHT - 103,
    size: 8.5,
    font: fontSansBold,
    color: COLOR_GOLD,
  });

  // Certificate ID badge (top right)
  const badgeWidth = 236;
  const badgeHeight = 36;
  const badgeX = A4_LANDSCAPE_WIDTH - 64 - badgeWidth;
  const badgeY = A4_LANDSCAPE_HEIGHT - 106;
  page.drawRectangle({
    x: badgeX,
    y: badgeY,
    width: badgeWidth,
    height: badgeHeight,
    color: COLOR_BADGE_BG,
    borderColor: COLOR_BORDER_LIGHT,
    borderWidth: 1,
  });
  page.drawText('CERTIFICATE ID', {
    x: badgeX + 12,
    y: badgeY + 23,
    size: 7,
    font: fontSansBold,
    color: COLOR_EMERALD_ACCENT,
  });
  page.drawText(certificateCode, {
    x: badgeX + 12,
    y: badgeY + 9,
    size: 11,
    font: fontSansBold,
    color: COLOR_TEXT_PRIMARY,
  });

  // Formal Certificate Title
  drawCenteredText(
    page,
    'CERTIFICATE OF VOLUNTEER SERVICE',
    438,
    fontSerifBold,
    26,
    COLOR_TEXT_PRIMARY
  );

  // Centered gold divider line
  page.drawLine({
    start: {x: A4_LANDSCAPE_WIDTH / 2 - 140, y: 423},
    end: {x: A4_LANDSCAPE_WIDTH / 2 + 140, y: 423},
    thickness: 1.5,
    color: COLOR_GOLD,
  });

  drawCenteredText(
    page,
    'This official credential certifies that',
    396,
    fontSerifItalic,
    14,
    COLOR_TEXT_SECONDARY
  );

  // Volunteer Name (dynamically sized to stay inside margins)
  const nameFontSize = fitFontSize(fontSerifBold, studentName, 660, 30, 16);
  drawCenteredText(
    page,
    studentName,
    356,
    fontSerifBold,
    nameFontSize,
    COLOR_EMERALD_DARK
  );

  // Student Platform ID subtitle
  drawCenteredText(
    page,
    `Student Platform ID: ${studentPlatformId}`,
    333,
    fontSansBold,
    10.5,
    COLOR_TEXT_MUTED
  );

  // Event & NGO participation statement
  drawCenteredText(
    page,
    'has successfully completed verified volunteer service for the initiative',
    305,
    fontSans,
    11.5,
    COLOR_TEXT_SECONDARY
  );

  const eventLines = wrapTextLines(fontSansBold, `"${eventTitle}"`, 15.5, 660, 2);
  let cursorY = 281;
  for (const line of eventLines) {
    drawCenteredText(page, line, cursorY, fontSansBold, 15.5, COLOR_TEXT_PRIMARY);
    cursorY -= 20;
  }

  const ngoDisplayLine = ngoPlatformId
    ? `Organized by ${ngoName} (${ngoPlatformId})`
    : `Organized by ${ngoName}`;
  const ngoFontSize = fitFontSize(fontSansBold, ngoDisplayLine, 660, 12, 9);
  drawCenteredText(
    page,
    ngoDisplayLine,
    cursorY - 2,
    fontSansBold,
    ngoFontSize,
    COLOR_EMERALD_ACCENT
  );

  drawCenteredText(
    page,
    `Event Dates: ${eventDatesText}`,
    cursorY - 20,
    fontSans,
    10.5,
    COLOR_TEXT_SECONDARY
  );

  // 3-Column Summary Metrics Cards
  const cardTopY = 148;
  const cardHeight = 56;
  const totalCardsWidth = 680;
  const cardGap = 16;
  const singleCardWidth = (totalCardsWidth - cardGap * 2) / 3;
  const startX = (A4_LANDSCAPE_WIDTH - totalCardsWidth) / 2;

  const metricCards = [
    {label: 'VERIFIED VOLUNTEER HOURS', value: hoursText},
    {label: 'EARNED CREDITS', value: creditsText},
    {label: 'ISSUE DATE (UTC)', value: issueDateText},
  ];

  metricCards.forEach((card, index) => {
    const cx = startX + index * (singleCardWidth + cardGap);
    page.drawRectangle({
      x: cx,
      y: cardTopY,
      width: singleCardWidth,
      height: cardHeight,
      color: COLOR_BADGE_BG,
      borderColor: COLOR_BORDER_LIGHT,
      borderWidth: 1,
    });

    const labelWidth = fontSansBold.widthOfTextAtSize(card.label, 8);
    page.drawText(card.label, {
      x: cx + (singleCardWidth - labelWidth) / 2,
      y: cardTopY + 37,
      size: 8,
      font: fontSansBold,
      color: COLOR_EMERALD_ACCENT,
    });

    const valSize = fitFontSize(
      fontSansBold,
      card.value,
      singleCardWidth - 20,
      15,
      10
    );
    const valWidth = fontSansBold.widthOfTextAtSize(card.value, valSize);
    page.drawText(card.value, {
      x: cx + (singleCardWidth - valWidth) / 2,
      y: cardTopY + 14,
      size: valSize,
      font: fontSansBold,
      color: COLOR_TEXT_PRIMARY,
    });
  });

  // Footer: Issuing Authority (left) & Verification Metadata (right)
  page.drawLine({
    start: {x: 64, y: 122},
    end: {x: A4_LANDSCAPE_WIDTH - 64, y: 122},
    thickness: 0.75,
    color: COLOR_BORDER_LIGHT,
  });

  page.drawText('ISSUING ORGANIZATION & SIGNATORY', {
    x: 64,
    y: 105,
    size: 8,
    font: fontSansBold,
    color: COLOR_EMERALD_ACCENT,
  });
  const footerNgoSize = fitFontSize(fontSansBold, ngoName, 310, 11, 8.5);
  page.drawText(ngoName, {
    x: 64,
    y: 90,
    size: footerNgoSize,
    font: fontSansBold,
    color: COLOR_TEXT_PRIMARY,
  });
  const signatoryLine = signatoryName
    ? `Signed by: ${signatoryName}${signatoryDesignation ? ` (${signatoryDesignation})` : ''}`
    : ngoPlatformId
      ? `Verified Partner ID: ${ngoPlatformId}`
      : 'Verified Partner Organization';
  const sigLineSize = fitFontSize(fontSans, signatoryLine, 320, 8.5, 7);
  page.drawText(signatoryLine, {
    x: 64,
    y: 77,
    size: sigLineSize,
    font: fontSans,
    color: COLOR_TEXT_SECONDARY,
  });
  if (signatoryName && ngoPlatformId) {
    page.drawText(`Verified Partner ID: ${ngoPlatformId}`, {
      x: 64,
      y: 65,
      size: 7.5,
      font: fontSans,
      color: COLOR_TEXT_MUTED,
    });
  }

  const rightColX = 410;
  page.drawText('CERTIFICATE VERIFICATION', {
    x: rightColX,
    y: 103,
    size: 8,
    font: fontSansBold,
    color: COLOR_EMERALD_ACCENT,
  });
  page.drawText(`Verification Code: ${certificateCode}   |   Signature: ${fingerprint}`, {
    x: rightColX,
    y: 88,
    size: 8.5,
    font: fontSansBold,
    color: COLOR_TEXT_PRIMARY,
  });
  const urlLines = wrapTextLines(
    fontSans,
    `Verify at: ${verificationUrl}`,
    8.5,
    A4_LANDSCAPE_WIDTH - 64 - rightColX,
    2
  );
  urlLines.forEach((uLine, idx) => {
    page.drawText(uLine, {
      x: rightColX,
      y: 74 - idx * 11,
      size: 8.5,
      font: fontSans,
      color: COLOR_TEXT_SECONDARY,
    });
  });

  drawCenteredText(
    page,
    'Generated on demand from immutable VOLUNTEERLY attendance and credit ledger records.',
    46,
    fontSans,
    7.5,
    COLOR_TEXT_MUTED
  );

  const pdfBytes = await pdfDoc.save({useObjectStreams: false});
  const filename = sanitizeCertificateFilename(certificateCode);
  const headers = buildCertificatePdfHeaders(certificateCode, pdfBytes.byteLength);

  return {
    buffer: pdfBytes,
    filename,
    headers,
    certificateCode,
  };
}

export async function generateCertificatePdfById(
  certificateId: mongoose.Types.ObjectId | string,
  options: GenerateCertificatePdfOptions = {}
): Promise<GeneratedCertificatePdf> {
  const idStr =
    typeof certificateId === 'string'
      ? certificateId.trim()
      : String(certificateId || '');
  if (!idStr || !mongoose.Types.ObjectId.isValid(idStr)) {
    throw createPdfServiceError('Valid certificateId is required.', 400);
  }

  const certificate = await Certificate.findById(idStr);
  if (!certificate) {
    throw createPdfServiceError('Certificate not found.', 404);
  }

  return generateCertificatePdfBuffer(certificate, options);
}
