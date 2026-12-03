import { formatDurationHuman, formatMeetingDateTime } from '../../utils/formatters.js';
import { formatLanguageDisplay } from '../../utils/languages.js';
import { getTemplateLabel } from '../../utils/templates.js';

const FONT_MANIFEST = [
  { file: 'NotoSans-Regular.ttf', pdfFamily: 'NotoSans', cssFamily: 'Noto Sans', style: 'normal', weight: '400' },
  { file: 'NotoSans-Bold.ttf', pdfFamily: 'NotoSans', cssFamily: 'Noto Sans', style: 'bold', weight: '700' },
  {
    file: 'NotoSansDevanagari-Regular.ttf',
    pdfFamily: 'NotoSansDevanagari',
    cssFamily: 'Noto Sans Devanagari',
    style: 'normal',
    weight: '400',
  },
  {
    file: 'NotoSansDevanagari-Bold.ttf',
    pdfFamily: 'NotoSansDevanagari',
    cssFamily: 'Noto Sans Devanagari',
    style: 'bold',
    weight: '700',
  },
];

// Matches complex shaping scripts & non-Latin/symbol blocks that require browser HarfBuzz shaping
const COMPLEX_SCRIPT_REGEX =
  /[\u0590-\u077F\u0900-\u0DFF\u0E00-\u0E7F\u1100-\u11FF\u2190-\u27BF\u3000-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFB50-\uFEFF\u{1F000}-\u{1FAFF}]/u;
const DEVANAGARI_RUN_REGEX = /[\u0900-\u097F\uA8E0-\uA8FF\u200C\u200D]+|[^\u0900-\u097F\uA8E0-\uA8FF\u200C\u200D]+/g;
const DEVANAGARI_CHAR_REGEX = /[\u0900-\u097F\uA8E0-\uA8FF]/;
const RTL_START_REGEX = /^\s*[\u0590-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

const BRAND = {
  navy: [15, 23, 42],       // #0F172A
  indigo: [79, 70, 229],    // #4F46E5
  purple: [124, 58, 237],   // #7C3AED
  slateDark: [30, 41, 59],  // #1E293B
  slateBody: [51, 65, 85],  // #334155
  slateMuted: [100, 116, 139], // #64748B
  border: [226, 232, 240],  // #E2E8F0
  cardBg: [248, 250, 252],  // #F8FAFC
  decisionBg: [245, 243, 255], // #F5F3FF
  amberBg: [255, 251, 235], // #FFFBEB
  amberInk: [146, 64, 14],  // #92400E
  amberBorder: [253, 230, 138], // #FDE68A
  roseBg: [255, 241, 242],  // #FFF1F2
  roseInk: [159, 18, 57],   // #9F1239
  emeraldBg: [236, 253, 245], // #ECFDF5
  emeraldInk: [6, 95, 70],  // #065F46
  white: [255, 255, 255],
};

let cachedFontBuffersPromise = null;
let loadedBrowserFonts = false;

export function normalizePdfText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\r\n?/g, '\n')
    // Strip ASCII C0 control characters except \n and \t while keeping ZWJ/ZWNJ for Indic/Arabic shaping
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .normalize('NFC')
    .trim();
}

export function hasComplexScript(text) {
  return COMPLEX_SCRIPT_REGEX.test(String(text || ''));
}

export function formatReportLanguageLabel(meeting = {}) {
  const txCode = meeting.transcriptLanguage || 'auto';
  const baseLabel = formatLanguageDisplay(txCode, 'Auto-Detect');
  const detected = Array.isArray(meeting.detectedLanguages)
    ? meeting.detectedLanguages.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)
    : [];
  if (txCode === 'auto' && detected.length > 0) {
    return `${baseLabel} (Detected: ${detected.join(', ')})`;
  }
  return baseLabel;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x4000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function loadPdfFontAssets() {
  if (!cachedFontBuffersPromise) {
    cachedFontBuffersPromise = Promise.all(
      FONT_MANIFEST.map(async (entry) => {
        try {
          const res = await fetch(`/fonts/${entry.file}`);
          if (!res.ok) return null;
          const ab = await res.arrayBuffer();
          return {
            ...entry,
            ab,
            b64: arrayBufferToBase64(ab),
          };
        } catch {
          return null;
        }
      })
    );
  }
  const assets = (await cachedFontBuffersPromise).filter(Boolean);

  if (!loadedBrowserFonts && typeof FontFace !== 'undefined' && typeof document !== 'undefined') {
    await Promise.all(
      assets.map(async (asset) => {
        try {
          const ff = new FontFace(asset.cssFamily, asset.ab, { weight: asset.weight });
          await ff.load();
          document.fonts.add(ff);
        } catch {
          // Ignore browser FontFace registration failures; system fallback stack still applies
        }
      })
    );
    try {
      await document.fonts.ready;
    } catch {
      // Ignore
    }
    loadedBrowserFonts = true;
  }

  return assets;
}

function rgbToCss([r, g, b]) {
  return `rgb(${r}, ${g}, ${b})`;
}

const graphemeSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function splitGraphemes(str) {
  if (!graphemeSegmenter) return Array.from(str);
  return Array.from(graphemeSegmenter.segment(str), (s) => s.segment);
}

function wrapCanvasParagraph(ctx, text, maxWidth) {
  const clean = normalizePdfText(text);
  if (!clean) return [];

  const paragraphs = clean.split('\n');
  const wrapped = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      wrapped.push('');
      continue;
    }

    const tokens = trimmed.split(/(\s+)/);
    let currentLine = '';

    for (const token of tokens) {
      if (!token) continue;
      if (/^\s+$/.test(token) && !currentLine) continue;

      const candidate = currentLine + token;
      if (ctx.measureText(candidate).width <= maxWidth) {
        currentLine = candidate;
        continue;
      }

      if (currentLine.trim()) {
        wrapped.push(currentLine.trimEnd());
        currentLine = /^\s+$/.test(token) ? '' : token.trimStart();
      } else {
        currentLine = token.trimStart();
      }

      // Break single oversized token safely along grapheme clusters so Indic matras never split
      if (ctx.measureText(currentLine).width > maxWidth) {
        let clusterLine = '';
        for (const g of splitGraphemes(currentLine)) {
          if (ctx.measureText(clusterLine + g).width > maxWidth && clusterLine) {
            wrapped.push(clusterLine);
            clusterLine = g;
          } else {
            clusterLine += g;
          }
        }
        currentLine = clusterLine;
      }
    }

    if (currentLine.trim()) {
      wrapped.push(currentLine.trimEnd());
    }
  }

  return wrapped;
}

function buildSearchableRunSlice(line) {
  // Replace non-NotoSans / non-Devanagari glyphs only in the invisible PDF text layer to avoid .notdef issues
  return line.match(DEVANAGARI_RUN_REGEX) || [line];
}

function sanitizeSpeakerPalette(speaker = 'Speaker 1') {
  const num = parseInt(String(speaker).replace(/\D+/g, ''), 10) || 1;
  const palettes = [
    { bg: [238, 242, 255], text: [67, 56, 202], border: [199, 210, 254] },  // indigo
    { bg: [240, 249, 255], text: [3, 105, 161], border: [186, 230, 253] },  // sky
    { bg: [236, 253, 245], text: [4, 120, 87], border: [167, 243, 208] },   // emerald
    { bg: [250, 245, 255], text: [126, 34, 206], border: [233, 213, 255] }, // purple
  ];
  return palettes[(num - 1) % palettes.length];
}

export async function exportMeetingToPdf(meeting, { save = true } = {}) {
  if (!meeting || typeof meeting !== 'object') {
    throw new Error('Meeting data is required to generate a PDF report.');
  }

  const [{ jsPDF }, fontAssets] = await Promise.all([import('jspdf'), loadPdfFontAssets()]);

  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 44;
  const maxWidth = pageWidth - margin * 2;
  const topMarginFirstPage = 38;
  const topMarginRunning = 56;
  const bottomLimit = pageHeight - 48;

  const hasNotoSans = fontAssets.some((a) => a.pdfFamily === 'NotoSans' && a.style === 'normal');
  const hasNotoBold = fontAssets.some((a) => a.pdfFamily === 'NotoSans' && a.style === 'bold');
  const hasDevanagari = fontAssets.some((a) => a.pdfFamily === 'NotoSansDevanagari');

  for (const asset of fontAssets) {
    try {
      doc.addFileToVFS(asset.file, asset.b64);
      doc.addFont(asset.file, asset.pdfFamily, asset.style);
    } catch {
      // Ignore duplicate registration
    }
  }

  const baseFont = hasNotoSans ? 'NotoSans' : 'helvetica';
  const boldStyle = hasNotoBold || baseFont === 'helvetica' ? 'bold' : 'normal';
  const devaFont = hasDevanagari ? 'NotoSansDevanagari' : baseFont;

  // Shared offscreen Canvas2D for HarfBuzz-shaped complex scripts (reused across all paragraphs/segments)
  const sharedCanvas =
    typeof document !== 'undefined' ? document.createElement('canvas') : null;
  const canvasCtx = sharedCanvas ? sharedCanvas.getContext('2d') : null;
  const CANVAS_SCALE = 2.5;
  const CSS_FONT_STACK =
    '"Noto Sans", "Noto Sans Devanagari", "Nirmala UI", "Mangal", "Segoe UI", "PingFang SC", "Meiryo", "Tahoma", sans-serif';

  let y = topMarginFirstPage;
  let activeContinuationTitle = '';

  const setFontSafe = (family, style = 'normal') => {
    try {
      doc.setFont(family, style);
    } catch {
      doc.setFont(baseFont, style === 'bold' ? boldStyle : 'normal');
    }
  };

  const addNewPage = () => {
    doc.addPage();
    y = topMarginRunning;
    if (activeContinuationTitle) {
      setFontSafe(baseFont, boldStyle);
      doc.setFontSize(9.5);
      doc.setTextColor(...BRAND.indigo);
      doc.text(`${activeContinuationTitle} (continued)`, margin, y);
      y += 14;
      doc.setDrawColor(...BRAND.border);
      doc.setLineWidth(0.5);
      doc.line(margin, y - 4, pageWidth - margin, y - 4);
      y += 6;
    }
  };

  const ensureSpace = (needed = 24) => {
    if (y + needed > bottomLimit) {
      addNewPage();
      return true;
    }
    return false;
  };

  const measureParagraph = (text, { width = maxWidth, fontSize = 10, lineHeight = 14.5, weight = 'normal' } = {}) => {
    const clean = normalizePdfText(text);
    if (!clean) return { lines: [], height: 0, complex: false };
    const complex = hasComplexScript(clean) && Boolean(canvasCtx);
    if (complex) {
      canvasCtx.font = `${weight === 'bold' ? '700' : '400'} ${fontSize}px ${CSS_FONT_STACK}`;
      const lines = wrapCanvasParagraph(canvasCtx, clean, width);
      return { lines, height: lines.length * lineHeight, complex: true };
    }
    setFontSafe(baseFont, weight === 'bold' ? boldStyle : 'normal');
    doc.setFontSize(fontSize);
    const lines = doc.splitTextToSize(clean, width);
    return { lines, height: lines.length * lineHeight, complex: false };
  };

  const drawComplexLine = (
    lineText,
    { x, topY, width, fontSize, lineHeight, color, bgColor, weight = 'normal' }
  ) => {
    // 1. Paint underlying extractable Unicode text layer in matching bgColor so PDF readers & extractors preserve UTF-8
    const safeBaselineY = topY + fontSize * 0.85;
    doc.setFontSize(fontSize * 0.88);
    doc.setTextColor(...bgColor);
    let cursorX = x;
    const runs = buildSearchableRunSlice(lineText);
    for (const run of runs) {
      const useDeva = hasDevanagari && DEVANAGARI_CHAR_REGEX.test(run);
      const fam = useDeva ? devaFont : baseFont;
      setFontSafe(fam, weight === 'bold' ? boldStyle : 'normal');
      try {
        doc.text(run, cursorX, safeBaselineY);
        cursorX += Math.min(doc.getTextWidth(run), Math.max(0, x + width - cursorX));
      } catch {
        // Skip unsupported control/symbol fallback without crashing
      }
    }

    // 2. Render browser HarfBuzz-shaped visual strip at high DPI on top
    if (!canvasCtx || !sharedCanvas) return;
    const pxWidth = Math.max(4, Math.ceil(width * CANVAS_SCALE));
    const pxHeight = Math.max(4, Math.ceil(lineHeight * CANVAS_SCALE));
    if (sharedCanvas.width !== pxWidth || sharedCanvas.height !== pxHeight) {
      sharedCanvas.width = pxWidth;
      sharedCanvas.height = pxHeight;
    }
    canvasCtx.setTransform(1, 0, 0, 1, 0, 0);
    canvasCtx.fillStyle = rgbToCss(bgColor);
    canvasCtx.fillRect(0, 0, pxWidth, pxHeight);

    canvasCtx.scale(CANVAS_SCALE, CANVAS_SCALE);
    canvasCtx.font = `${weight === 'bold' ? '700' : '400'} ${fontSize}px ${CSS_FONT_STACK}`;
    canvasCtx.fillStyle = rgbToCss(color);
    canvasCtx.textBaseline = 'middle';
    const isRtl = RTL_START_REGEX.test(lineText);
    canvasCtx.direction = isRtl ? 'rtl' : 'ltr';
    canvasCtx.textAlign = isRtl ? 'right' : 'left';
    canvasCtx.fillText(lineText, isRtl ? width : 0, lineHeight / 2);

    const pngData = sharedCanvas.toDataURL('image/png');
    doc.addImage(pngData, 'PNG', x, topY, width, lineHeight, undefined, 'FAST');
  };

  const drawTextBlock = (
    text,
    {
      x = margin,
      width = maxWidth,
      fontSize = 10,
      lineHeight = 14.5,
      color = BRAND.slateBody,
      bgColor = BRAND.white,
      weight = 'normal',
      gapAfter = 6,
      allowPageSplit = true,
    } = {}
  ) => {
    const measured = measureParagraph(text, { width, fontSize, lineHeight, weight });
    if (measured.lines.length === 0) return;

    if (measured.complex) {
      for (const line of measured.lines) {
        if (allowPageSplit) ensureSpace(lineHeight + 2);
        if (line === '') {
          y += lineHeight * 0.6;
          continue;
        }
        drawComplexLine(line, {
          x,
          topY: y,
          width,
          fontSize,
          lineHeight,
          color,
          bgColor,
          weight,
        });
        y += lineHeight;
      }
      y += gapAfter;
      return;
    }

    setFontSafe(baseFont, weight === 'bold' ? boldStyle : 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(...color);
    for (const line of measured.lines) {
      if (allowPageSplit) ensureSpace(lineHeight + 2);
      if (line === '') {
        y += lineHeight * 0.6;
        continue;
      }
      doc.text(line, x, y + fontSize * 0.85);
      y += lineHeight;
    }
    y += gapAfter;
  };

  const drawSectionHeading = (numberLabel, titleText, continuationLabel = '', minFollowHeight = 48) => {
    activeContinuationTitle = '';
    ensureSpace(34 + minFollowHeight);
    y += 6;
    // Left vertical purple accent bar + section pill
    doc.setFillColor(...BRAND.indigo);
    doc.roundedRect(margin, y, 4, 17, 1.5, 1.5, 'F');

    setFontSafe(baseFont, boldStyle);
    doc.setFontSize(12.5);
    doc.setTextColor(...BRAND.navy);
    doc.text(`${numberLabel}. ${titleText}`, margin + 12, y + 12.5);

    doc.setDrawColor(...BRAND.border);
    doc.setLineWidth(0.7);
    doc.line(margin, y + 22, pageWidth - margin, y + 22);

    y += 30;
    if (continuationLabel) {
      activeContinuationTitle = continuationLabel;
    }
  };

  // ==================== COVER / HEADER BLOCK ====================
  // Top accent ribbon (navy + purple split)
  doc.setFillColor(...BRAND.navy);
  doc.rect(0, 0, pageWidth * 0.62, 6, 'F');
  doc.setFillColor(...BRAND.purple);
  doc.rect(pageWidth * 0.62, 0, pageWidth * 0.38, 6, 'F');

  // Brand mark + Wordmark + Tagline
  doc.setFillColor(...BRAND.indigo);
  doc.roundedRect(margin, y, 24, 24, 5, 5, 'F');
  setFontSafe(baseFont, boldStyle);
  doc.setFontSize(13);
  doc.setTextColor(...BRAND.white);
  doc.text('V', margin + 7.8, y + 16.5);

  doc.setFontSize(13);
  doc.setTextColor(...BRAND.navy);
  doc.text('VINXA', margin + 32, y + 11.5);
  setFontSafe(baseFont, 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...BRAND.slateMuted);
  doc.text('Open a tab. Start talking.', margin + 32, y + 22.5);

  // Report Subtitle Pill on Right
  const subtitleText = 'AI Meeting Intelligence Report';
  setFontSafe(baseFont, boldStyle);
  doc.setFontSize(8.5);
  const subW = doc.getTextWidth(subtitleText) + 18;
  doc.setFillColor(...BRAND.decisionBg);
  doc.setDrawColor(221, 214, 254);
  doc.setLineWidth(0.6);
  doc.roundedRect(pageWidth - margin - subW, y + 2, subW, 20, 10, 10, 'FD');
  doc.setTextColor(...BRAND.purple);
  doc.text(subtitleText, pageWidth - margin - subW + 9, y + 15);

  y += 38;

  // Meeting Title
  const cleanTitle = normalizePdfText(meeting.title || 'Untitled Meeting') || 'Untitled Meeting';
  drawTextBlock(cleanTitle, {
    x: margin,
    width: maxWidth,
    fontSize: 19,
    lineHeight: 24,
    color: BRAND.navy,
    bgColor: BRAND.white,
    weight: 'bold',
    gapAfter: 6,
    allowPageSplit: false,
  });

  // Template + Status badge line
  const templateLabel = getTemplateLabel(meeting.template || 'general');
  setFontSafe(baseFont, 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...BRAND.slateMuted);
  doc.text(`Template: ${templateLabel}`, margin, y + 9);
  y += 18;

  // Structured Metadata Grid Card (row 1: Date/Duration/Participants; row 2: Language [2 cols] + Generated [1 col])
  const notes = meeting.notes || {};
  const participantCount =
    meeting.speakerCount || notes.participants?.length || new Set((meeting.transcript || []).map((s) => s.speaker)).size || 0;
  const metaItems = [
    { label: 'MEETING DATE & TIME', value: formatMeetingDateTime(meeting.startedAt) || 'Not specified', row: 0, col: 0, span: 1 },
    { label: 'DURATION', value: formatDurationHuman(meeting.durationSeconds), row: 0, col: 1, span: 1 },
    { label: 'PARTICIPANTS', value: participantCount > 0 ? `${participantCount} speaker${participantCount === 1 ? '' : 's'}` : 'Not specified', row: 0, col: 2, span: 1 },
    { label: 'MEETING LANGUAGE', value: formatReportLanguageLabel(meeting), row: 1, col: 0, span: 2 },
    { label: 'REPORT GENERATED', value: formatMeetingDateTime(new Date().toISOString()), row: 1, col: 2, span: 1 },
  ];

  const cardTop = y;
  const cardPadX = 14;
  const cardPadY = 11;
  const colW = (maxWidth - cardPadX * 2 - 20) / 3;
  const cardHeight = 76;

  doc.setFillColor(...BRAND.cardBg);
  doc.setDrawColor(...BRAND.border);
  doc.setLineWidth(0.7);
  doc.roundedRect(margin, cardTop, maxWidth, cardHeight, 6, 6, 'FD');

  metaItems.forEach((item) => {
    const cellX = margin + cardPadX + item.col * (colW + 10);
    const cellY = cardTop + cardPadY + item.row * 31;
    const cellW = item.span === 2 ? colW * 2 + 10 : colW;

    setFontSafe(baseFont, boldStyle);
    doc.setFontSize(7.2);
    doc.setTextColor(...BRAND.slateMuted);
    doc.text(item.label, cellX, cellY + 7);

    setFontSafe(baseFont, boldStyle);
    doc.setFontSize(8.8);
    doc.setTextColor(...BRAND.navy);
    const valLines = doc.splitTextToSize(normalizePdfText(item.value), cellW);
    doc.text(valLines[0] || '', cellX, cellY + 19.5);
  });

  y = cardTop + cardHeight + 16;

  // ==================== SECTION 1 — EXECUTIVE SUMMARY ====================
  drawSectionHeading('1', 'Executive Summary');
  const rawSummary = normalizePdfText(notes.summary);
  const summaryUnavailable =
    !rawSummary ||
    notes.providerUsed === 'error' ||
    notes.providerUsed === 'unconfigured' ||
    /AI note generation failed|AI summary generation encountered an error/i.test(rawSummary);

  if (summaryUnavailable) {
    const noticeMsg =
      rawSummary && !/Transcript saved, but AI summary generation encountered an error/i.test(rawSummary)
        ? rawSummary
        : 'AI summary is unavailable for this session. The complete original meeting transcript is preserved below without alteration.';
    const m = measureParagraph(noticeMsg, { width: maxWidth - 24, fontSize: 9.5, lineHeight: 14 });
    const boxH = Math.max(36, m.height + 18);
    ensureSpace(boxH + 6);
    doc.setFillColor(...BRAND.amberBg);
    doc.setDrawColor(...BRAND.amberBorder);
    doc.setLineWidth(0.7);
    doc.roundedRect(margin, y, maxWidth, boxH, 5, 5, 'FD');
    y += 9;
    drawTextBlock(noticeMsg, {
      x: margin + 12,
      width: maxWidth - 24,
      fontSize: 9.5,
      lineHeight: 14,
      color: BRAND.amberInk,
      bgColor: BRAND.amberBg,
      gapAfter: 12,
    });
  } else {
    const paragraphs = rawSummary
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const para of paragraphs) {
      drawTextBlock(para, {
        x: margin,
        width: maxWidth,
        fontSize: 10.2,
        lineHeight: 15,
        color: BRAND.slateDark,
        bgColor: BRAND.white,
        gapAfter: 7,
      });
    }
    y += 4;
  }

  // ==================== SECTION 2 — KEY DISCUSSION POINTS ====================
  drawSectionHeading('2', 'Key Discussion Points', '2. Key Discussion Points');
  if (Array.isArray(notes.keyPoints) && notes.keyPoints.length > 0) {
    notes.keyPoints.forEach((pt, idx) => {
      const pointText =
        typeof pt === 'string'
          ? pt
          : [pt?.topic, pt?.explanation || pt?.text, pt?.speaker ? `(${pt.speaker})` : ''].filter(Boolean).join(' — ');
      const cleanPt = normalizePdfText(pointText);
      if (!cleanPt) return;

      const textX = margin + 24;
      const textW = maxWidth - 24;
      const m = measureParagraph(cleanPt, { width: textW, fontSize: 9.8, lineHeight: 14.5 });
      ensureSpace(Math.min(m.height + 10, 44));

      // Numbered indigo pill badge
      doc.setFillColor(238, 242, 255);
      doc.roundedRect(margin, y + 1, 16, 14, 3, 3, 'F');
      setFontSafe(baseFont, boldStyle);
      doc.setFontSize(8.2);
      doc.setTextColor(...BRAND.indigo);
      const numStr = String(idx + 1);
      const numW = doc.getTextWidth(numStr);
      doc.text(numStr, margin + (16 - numW) / 2, y + 10.8);

      drawTextBlock(cleanPt, {
        x: textX,
        width: textW,
        fontSize: 9.8,
        lineHeight: 14.5,
        color: BRAND.slateBody,
        bgColor: BRAND.white,
        gapAfter: 6,
      });
    });
  } else {
    drawTextBlock('No key discussion points recorded.', {
      fontSize: 9.8,
      color: BRAND.slateMuted,
      gapAfter: 8,
    });
  }

  // ==================== SECTION 3 — DECISIONS MADE ====================
  drawSectionHeading('3', 'Decisions Made');
  const decisions = (notes.decisions || []).map(normalizePdfText).filter(Boolean);
  if (decisions.length > 0) {
    for (const decision of decisions) {
      const m = measureParagraph(decision, { width: maxWidth - 32, fontSize: 9.8, lineHeight: 14.5 });
      const boxH = m.height + 14;
      ensureSpace(boxH + 6);

      doc.setFillColor(...BRAND.decisionBg);
      doc.roundedRect(margin, y, maxWidth, boxH, 4, 4, 'F');
      doc.setFillColor(...BRAND.purple);
      doc.rect(margin, y, 3.5, boxH, 'F');

      // Vector checkmark inside subtle purple circle (font-independent)
      doc.setFillColor(...BRAND.purple);
      doc.circle(margin + 13.5, y + 13.5, 4.8, 'F');
      doc.setDrawColor(...BRAND.white);
      doc.setLineWidth(1.1);
      doc.line(margin + 11.4, y + 13.6, margin + 12.9, y + 15.1);
      doc.line(margin + 12.9, y + 15.1, margin + 15.7, y + 11.9);

      const savedY = y;
      y += 7;
      drawTextBlock(decision, {
        x: margin + 23,
        width: maxWidth - 32,
        fontSize: 9.8,
        lineHeight: 14.5,
        color: BRAND.slateDark,
        bgColor: BRAND.decisionBg,
        gapAfter: 0,
        allowPageSplit: false,
      });
      y = savedY + boxH + 6;
    }
  } else {
    ensureSpace(34);
    doc.setFillColor(...BRAND.cardBg);
    doc.setDrawColor(...BRAND.border);
    doc.setLineWidth(0.6);
    doc.roundedRect(margin, y, maxWidth, 28, 4, 4, 'FD');
    setFontSafe(baseFont, 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...BRAND.slateMuted);
    doc.text('No explicit decisions recorded.', margin + 12, y + 17.5);
    y += 36;
  }

  // Optional Risks / Blockers / Notable Highlights Callout (Smart Content Formatting)
  const highlights = Array.isArray(notes.highlights) ? notes.highlights : [];
  const riskOrNotable = highlights.filter((h) => h && (h.text || h.note));
  if (riskOrNotable.length > 0) {
    activeContinuationTitle = '';
    ensureSpace(54);
    y += 4;
    setFontSafe(baseFont, boldStyle);
    doc.setFontSize(10.5);
    doc.setTextColor(...BRAND.navy);
    doc.text('Notable Moments, Risks & Highlights', margin, y + 11);
    y += 18;
    activeContinuationTitle = 'Notable Moments, Risks & Highlights';

    for (const h of riskOrNotable) {
      const cat = String(h.category || 'key_point').toLowerCase();
      const isRisk = cat === 'risk' || cat === 'blocker';
      const boxBg = isRisk ? BRAND.roseBg : BRAND.cardBg;
      const badgeInk = isRisk ? BRAND.roseInk : BRAND.indigo;
      const bodyStr = normalizePdfText(`${h.text || ''}${h.note ? ` — Note: ${h.note}` : ''}`);
      const m = measureParagraph(bodyStr, { width: maxWidth - 22, fontSize: 9.2, lineHeight: 13.5 });
      const boxH = m.height + 24;
      ensureSpace(boxH + 5);

      doc.setFillColor(...boxBg);
      doc.setDrawColor(...BRAND.border);
      doc.setLineWidth(0.5);
      doc.roundedRect(margin, y, maxWidth, boxH, 4, 4, 'FD');

      setFontSafe(baseFont, boldStyle);
      doc.setFontSize(7.8);
      doc.setTextColor(...badgeInk);
      const headerLine = `[${h.timestampLabel || '00:00:00'}]  ${cat.replace(/_/g, ' ').toUpperCase()}  •  ${normalizePdfText(h.speaker || 'Speaker 1')}`;
      doc.text(headerLine, margin + 10, y + 13);

      const savedY = y;
      y += 18;
      drawTextBlock(bodyStr, {
        x: margin + 10,
        width: maxWidth - 20,
        fontSize: 9.2,
        lineHeight: 13.5,
        color: BRAND.slateDark,
        bgColor: boxBg,
        gapAfter: 0,
        allowPageSplit: false,
      });
      y = savedY + boxH + 5;
    }
  }

  // ==================== SECTION 4 — ACTION ITEMS ====================
  drawSectionHeading('4', 'Action Items', '4. Action Items', 60);
  const actionItems = Array.isArray(notes.actionItems) ? notes.actionItems.filter((a) => a && a.task) : [];
  if (actionItems.length > 0) {
    const colDefs = [
      { label: 'TASK DESCRIPTION', width: maxWidth * 0.43 },
      { label: 'ASSIGNED TO', width: maxWidth * 0.19 },
      { label: 'PRIORITY', width: maxWidth * 0.11 },
      { label: 'DEADLINE', width: maxWidth * 0.15 },
      { label: 'STATUS', width: maxWidth * 0.12 },
    ];

    const drawActionHeader = () => {
      ensureSpace(32);
      doc.setFillColor(...BRAND.navy);
      doc.roundedRect(margin, y, maxWidth, 22, 3, 3, 'F');
      setFontSafe(baseFont, boldStyle);
      doc.setFontSize(7.6);
      doc.setTextColor(...BRAND.white);
      let cx = margin + 8;
      for (const col of colDefs) {
        doc.text(col.label, cx, y + 14);
        cx += col.width;
      }
      y += 22;
    };

    drawActionHeader();

    actionItems.forEach((item, idx) => {
      const taskFull = normalizePdfText(
        item.description ? `${item.task}\n${item.description}` : item.task
      );
      const ownerStr = normalizePdfText(item.assignee) || 'Unassigned';
      const prioStr = normalizePdfText(item.priority || 'medium').toUpperCase();
      const rawDead = normalizePdfText(item.deadline);
      const deadStr = !rawDead || /^unspecified$/i.test(rawDead) ? 'Not specified' : rawDead;
      const statusStr = normalizePdfText((item.status || 'pending').replace(/_/g, ' ')).toUpperCase();

      const mTask = measureParagraph(taskFull, { width: colDefs[0].width - 12, fontSize: 9, lineHeight: 13 });
      const mOwner = measureParagraph(ownerStr, { width: colDefs[1].width - 10, fontSize: 8.8, lineHeight: 12.5 });
      const mDead = measureParagraph(deadStr, { width: colDefs[3].width - 10, fontSize: 8.8, lineHeight: 12.5 });
      const rowH = Math.max(26, mTask.height + 12, mOwner.height + 12, mDead.height + 12);

      if (ensureSpace(rowH + 4)) {
        drawActionHeader();
      }

      const rowBg = idx % 2 === 1 ? BRAND.cardBg : BRAND.white;
      doc.setFillColor(...rowBg);
      doc.setDrawColor(...BRAND.border);
      doc.setLineWidth(0.5);
      doc.rect(margin, y, maxWidth, rowH, 'FD');

      const rowTop = y;
      let cx = margin + 8;

      // Col 0: Task description
      y = rowTop + 6;
      drawTextBlock(taskFull, {
        x: cx,
        width: colDefs[0].width - 12,
        fontSize: 9,
        lineHeight: 13,
        color: BRAND.slateDark,
        bgColor: rowBg,
        gapAfter: 0,
        allowPageSplit: false,
      });
      cx += colDefs[0].width;

      // Col 1: Assigned person
      y = rowTop + 6;
      drawTextBlock(ownerStr, {
        x: cx,
        width: colDefs[1].width - 10,
        fontSize: 8.8,
        lineHeight: 12.5,
        color: ownerStr === 'Unassigned' ? BRAND.slateMuted : BRAND.slateBody,
        bgColor: rowBg,
        gapAfter: 0,
        allowPageSplit: false,
      });
      cx += colDefs[1].width;

      // Col 2: Priority
      setFontSafe(baseFont, boldStyle);
      doc.setFontSize(7.8);
      doc.setTextColor(
        ...(prioStr === 'HIGH' ? BRAND.roseInk : prioStr === 'LOW' ? BRAND.slateMuted : BRAND.amberInk)
      );
      doc.text(prioStr, cx, rowTop + 15);
      cx += colDefs[2].width;

      // Col 3: Deadline
      y = rowTop + 6;
      drawTextBlock(deadStr, {
        x: cx,
        width: colDefs[3].width - 10,
        fontSize: 8.8,
        lineHeight: 12.5,
        color: deadStr === 'Not specified' ? BRAND.slateMuted : BRAND.slateBody,
        bgColor: rowBg,
        gapAfter: 0,
        allowPageSplit: false,
      });
      cx += colDefs[3].width;

      // Col 4: Status
      setFontSafe(baseFont, boldStyle);
      doc.setFontSize(7.6);
      doc.setTextColor(...(statusStr === 'COMPLETED' ? BRAND.emeraldInk : BRAND.indigo));
      doc.text(statusStr, cx, rowTop + 15);

      y = rowTop + rowH;
    });
    y += 10;
  } else {
    drawTextBlock('No action items recorded.', {
      fontSize: 9.8,
      color: BRAND.slateMuted,
      gapAfter: 10,
    });
  }

  // ==================== SECTION 5 — DEADLINES & COMMITMENTS ====================
  drawSectionHeading('5', 'Deadlines & Commitments', '5. Deadlines & Commitments', 60);
  const deadlines = Array.isArray(notes.deadlines) ? notes.deadlines.filter((d) => d && d.item) : [];
  if (deadlines.length > 0) {
    const dCols = [
      { label: 'COMMITMENT', width: maxWidth * 0.44 },
      { label: 'RESPONSIBLE', width: maxWidth * 0.22 },
      { label: 'DUE DATE', width: maxWidth * 0.18 },
      { label: 'CONTEXT', width: maxWidth * 0.16 },
    ];

    const drawDeadlineHeader = () => {
      ensureSpace(32);
      doc.setFillColor(...BRAND.navy);
      doc.roundedRect(margin, y, maxWidth, 22, 3, 3, 'F');
      setFontSafe(baseFont, boldStyle);
      doc.setFontSize(7.6);
      doc.setTextColor(...BRAND.white);
      let cx = margin + 8;
      for (const col of dCols) {
        doc.text(col.label, cx, y + 14);
        cx += col.width;
      }
      y += 22;
    };

    drawDeadlineHeader();

    deadlines.forEach((dl, idx) => {
      const itemStr = normalizePdfText(dl.item);
      const ownerStr = normalizePdfText(dl.owner) || 'Unassigned';
      const rawDate = normalizePdfText(dl.date);
      const dateStr = !rawDate || /^unspecified$/i.test(rawDate) ? 'Not specified' : rawDate;
      const relatedStr = normalizePdfText(dl.context || dl.relatedDiscussion) || 'Transcript';

      const mItem = measureParagraph(itemStr, { width: dCols[0].width - 12, fontSize: 9, lineHeight: 13 });
      const mOwner = measureParagraph(ownerStr, { width: dCols[1].width - 10, fontSize: 8.8, lineHeight: 12.5 });
      const mDate = measureParagraph(dateStr, { width: dCols[2].width - 10, fontSize: 8.8, lineHeight: 12.5 });
      const rowH = Math.max(24, mItem.height + 12, mOwner.height + 12, mDate.height + 12);

      if (ensureSpace(rowH + 4)) {
        drawDeadlineHeader();
      }

      const rowBg = idx % 2 === 1 ? BRAND.cardBg : BRAND.white;
      doc.setFillColor(...rowBg);
      doc.setDrawColor(...BRAND.border);
      doc.setLineWidth(0.5);
      doc.rect(margin, y, maxWidth, rowH, 'FD');

      const rowTop = y;
      let cx = margin + 8;

      y = rowTop + 6;
      drawTextBlock(itemStr, {
        x: cx,
        width: dCols[0].width - 12,
        fontSize: 9,
        lineHeight: 13,
        color: BRAND.slateDark,
        bgColor: rowBg,
        gapAfter: 0,
        allowPageSplit: false,
      });
      cx += dCols[0].width;

      y = rowTop + 6;
      drawTextBlock(ownerStr, {
        x: cx,
        width: dCols[1].width - 10,
        fontSize: 8.8,
        lineHeight: 12.5,
        color: ownerStr === 'Unassigned' ? BRAND.slateMuted : BRAND.slateBody,
        bgColor: rowBg,
        gapAfter: 0,
        allowPageSplit: false,
      });
      cx += dCols[1].width;

      y = rowTop + 6;
      drawTextBlock(dateStr, {
        x: cx,
        width: dCols[2].width - 10,
        fontSize: 8.8,
        lineHeight: 12.5,
        color: dateStr === 'Not specified' ? BRAND.slateMuted : BRAND.indigo,
        bgColor: rowBg,
        weight: dateStr === 'Not specified' ? 'normal' : 'bold',
        gapAfter: 0,
        allowPageSplit: false,
      });
      cx += dCols[2].width;

      y = rowTop + 6;
      drawTextBlock(relatedStr, {
        x: cx,
        width: dCols[3].width - 10,
        fontSize: 8.4,
        lineHeight: 12,
        color: BRAND.slateMuted,
        bgColor: rowBg,
        gapAfter: 0,
        allowPageSplit: false,
      });

      y = rowTop + rowH;
    });
    y += 10;
  } else {
    drawTextBlock('No deadlines specified.', {
      fontSize: 9.8,
      color: BRAND.slateMuted,
      gapAfter: 10,
    });
  }

  // ==================== SECTION 6 — PARTICIPANTS ====================
  drawSectionHeading('6', 'Participants');
  const speakerSet = new Set();
  for (const p of notes.participants || []) {
    const cp = normalizePdfText(p);
    if (cp) speakerSet.add(cp);
  }
  for (const seg of meeting.transcript || []) {
    const sp = normalizePdfText(seg?.speaker);
    if (sp) speakerSet.add(sp);
  }
  const participants = Array.from(speakerSet);
  if (participants.length > 0) {
    drawTextBlock(participants.join('   •   '), {
      fontSize: 9.8,
      color: BRAND.slateDark,
      weight: 'bold',
      gapAfter: 10,
    });
  } else {
    drawTextBlock('No confirmed participant data available.', {
      fontSize: 9.8,
      color: BRAND.slateMuted,
      gapAfter: 10,
    });
  }

  // ==================== SECTION 7 — FULL TRANSCRIPT ====================
  drawSectionHeading('7', 'Full Transcript', '7. Full Transcript', 70);
  const transcript = Array.isArray(meeting.transcript) ? meeting.transcript : [];
  if (transcript.length > 0) {
    for (let i = 0; i < transcript.length; i += 1) {
      const seg = transcript[i];
      const segText = normalizePdfText(seg?.text);
      if (!segText) continue;

      const tsLabel = normalizePdfText(seg?.timestampLabel || '00:00:00');
      const speakerLabel = normalizePdfText(seg?.speaker || 'Speaker 1');
      const langTag = seg?.language ? String(seg.language).trim().toUpperCase() : '';
      const palette = sanitizeSpeakerPalette(speakerLabel);

      // Measure first line / segment height cleanly so header pill never orphans from text
      const measuredSeg = measureParagraph(segText, {
        width: maxWidth - 16,
        fontSize: 9.4,
        lineHeight: 14,
      });
      ensureSpace(Math.min(26 + measuredSeg.height, 56));

      // Header metadata strip for this segment: [Timestamp] + Speaker Pill + Optional Language Pill
      setFontSafe(baseFont, boldStyle);
      doc.setFontSize(8.2);
      const tsStr = `[${tsLabel}]`;
      const tsW = doc.getTextWidth(tsStr);
      doc.setTextColor(...BRAND.slateMuted);
      doc.text(tsStr, margin, y + 11);

      const spX = margin + tsW + 8;
      const spW = Math.min(doc.getTextWidth(speakerLabel) + 14, 150);
      doc.setFillColor(...palette.bg);
      doc.setDrawColor(...palette.border);
      doc.setLineWidth(0.5);
      doc.roundedRect(spX, y + 1, spW, 14, 3, 3, 'FD');
      doc.setTextColor(...palette.text);
      doc.text(speakerLabel, spX + 7, y + 10.5);

      if (langTag) {
        const lX = spX + spW + 6;
        const lW = doc.getTextWidth(langTag) + 10;
        doc.setFillColor(...BRAND.cardBg);
        doc.setDrawColor(...BRAND.border);
        doc.roundedRect(lX, y + 2, lW, 12, 2.5, 2.5, 'FD');
        doc.setFontSize(7.2);
        doc.setTextColor(...BRAND.slateMuted);
        doc.text(langTag, lX + 5, y + 10.2);
      }

      y += 18;

      // Full original transcript text indented cleanly with subtle left speaker bar
      const prevY = y;
      drawTextBlock(segText, {
        x: margin + 10,
        width: maxWidth - 14,
        fontSize: 9.4,
        lineHeight: 14,
        color: BRAND.slateDark,
        bgColor: BRAND.white,
        gapAfter: 7,
        allowPageSplit: true,
      });

      // Draw short visual connector bar on single-page segment block
      if (y > prevY) {
        doc.setDrawColor(...palette.border);
        doc.setLineWidth(1.2);
        doc.line(margin + 2, prevY, margin + 2, Math.max(prevY + 6, y - 9));
      }
    }
  } else {
    drawTextBlock('No transcript segments recorded.', {
      fontSize: 9.8,
      color: BRAND.slateMuted,
      gapAfter: 10,
    });
  }

  // ==================== RUNNING HEADERS & FOOTERS ====================
  activeContinuationTitle = '';
  const totalPages = doc.getNumberOfPages();
  const headerShortTitle = hasComplexScript(cleanTitle)
    ? 'VINXA Meeting Report'
    : cleanTitle.length > 52
      ? `${cleanTitle.slice(0, 49)}...`
      : cleanTitle;

  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);

    if (p > 1) {
      doc.setFillColor(...BRAND.indigo);
      doc.rect(0, 0, pageWidth, 3, 'F');
      setFontSafe(baseFont, boldStyle);
      doc.setFontSize(8);
      doc.setTextColor(...BRAND.navy);
      doc.text(`VINXA  |  ${headerShortTitle}`, margin, 26);

      setFontSafe(baseFont, 'normal');
      doc.setTextColor(...BRAND.slateMuted);
      const rightHdr = 'AI Meeting Intelligence Report';
      doc.text(rightHdr, pageWidth - margin - doc.getTextWidth(rightHdr), 26);

      doc.setDrawColor(...BRAND.border);
      doc.setLineWidth(0.5);
      doc.line(margin, 33, pageWidth - margin, 33);
    }

    // Footer on every page
    doc.setDrawColor(...BRAND.border);
    doc.setLineWidth(0.5);
    doc.line(margin, pageHeight - 34, pageWidth - margin, pageHeight - 34);

    setFontSafe(baseFont, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...BRAND.slateMuted);
    doc.text('VINXA — Open a tab. Start talking.', margin, pageHeight - 20);

    const pageStr = `Page ${p} of ${totalPages}`;
    doc.text(pageStr, pageWidth - margin - doc.getTextWidth(pageStr), pageHeight - 20);
  }

  const filename = `${getSafeBaseName(meeting)}.pdf`;
  if (save) {
    doc.save(filename);
  }
  const arrayBuffer = doc.output('arraybuffer');
  return { filename, pageCount: totalPages, arrayBuffer };
}

function downloadBlobFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function getSafeBaseName(meeting) {
  return (
    (meeting.title || 'vinxa-meeting')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'vinxa-meeting'
  );
}

export function buildMeetingMarkdown(meeting) {
  const notes = meeting.notes || {};
  const lines = [
    `# ${meeting.title || 'Untitled Meeting'}`,
    `- **Date:** ${formatMeetingDateTime(meeting.startedAt)}`,
    `- **Duration:** ${formatDurationHuman(meeting.durationSeconds)}`,
    `- **Speakers:** ${meeting.speakerCount || notes.participants?.length || 0}`,
    `- **Language:** ${formatReportLanguageLabel(meeting)}`,
    '',
    '## 1. Executive Summary',
    notes.summary || 'No summary generated.',
    '',
    '## 2. Key Discussion Points',
    ...(notes.keyPoints?.length ? notes.keyPoints.map((p) => `- ${p}`) : ['- None recorded']),
    '',
    '## 3. Decisions Made',
    ...(notes.decisions?.length ? notes.decisions.map((d) => `- ${d}`) : ['- No explicit decisions recorded.']),
    '',
    '## 4. Action Items',
    ...(notes.actionItems?.length
      ? notes.actionItems.map(
          (a) =>
            `- [${a.status || 'pending'}] **${a.task}** (Owner: ${a.assignee || 'Unassigned'}, Due: ${a.deadline || 'Not specified'}, Priority: ${a.priority || 'medium'})`
        )
      : ['- No action items recorded.']),
    '',
    '## 5. Deadlines & Commitments',
    ...(notes.deadlines?.length
      ? notes.deadlines.map((d) => `- ${d.item}: ${d.date || 'Not specified'} (${d.owner || 'Unassigned'})`)
      : ['- No deadlines specified.']),
    '',
    '## 6. Participants',
    notes.participants?.length ? notes.participants.join(', ') : 'Not specified',
    '',
    '## 7. Highlights',
    ...(notes.highlights?.length
      ? notes.highlights.map(
          (h) => `- [${h.timestampLabel || '00:00:00'}] **${h.speaker}**: ${h.text}${h.note ? ` _(Note: ${h.note})_` : ''}`
        )
      : ['- None']),
    '',
    '## 8. Full Transcript',
    ...(meeting.transcript?.length
      ? meeting.transcript.map((s) => `- \`[${s.timestampLabel}]\` **${s.speaker}**: ${s.text}`)
      : ['No transcript segments.']),
  ];
  return lines.join('\n');
}

export function exportMeetingToMarkdown(meeting) {
  downloadBlobFile(`${getSafeBaseName(meeting)}-notes.md`, buildMeetingMarkdown(meeting), 'text/markdown;charset=utf-8');
}

export function exportTranscriptToTxt(meeting) {
  const header = `${meeting.title || 'Untitled Meeting'}\nDate: ${formatMeetingDateTime(meeting.startedAt)}\nDuration: ${formatDurationHuman(meeting.durationSeconds)}\n\n`;
  const body = (meeting.transcript || [])
    .map((s) => `[${s.timestampLabel}] ${s.speaker}${s.language ? ` (${s.language})` : ''}: ${s.text}`)
    .join('\n');
  downloadBlobFile(`${getSafeBaseName(meeting)}-transcript.txt`, header + (body || 'No transcript segments.'), 'text/plain;charset=utf-8');
}
