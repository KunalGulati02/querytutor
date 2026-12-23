import type { AskAttachment, AskAttachmentPage } from "./types/api";

export const MAX_PDF_BYTES = 5 * 1024 * 1024;
export const MAX_PDF_PAGES = 15;
export const MAX_PDF_CHARS = 12000;
export const EMPTY_PDF_TEXT_ERROR =
  "No readable text found in this PDF. Scanned PDFs and image-only sheets are not supported yet — try a text-based PDF.";

export interface ExtractedPdfAttachment extends AskAttachment {
  char_count: number;
}

export interface PdfTextItemLike {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
}

export interface PdfPageLike {
  getTextContent: () => Promise<{ items: PdfTextItemLike[] }>;
}

export interface PdfDocumentLike {
  numPages: number;
  getPage: (pageNum: number) => Promise<PdfPageLike>;
  destroy?: () => Promise<void> | void;
}

export type PdfDocumentLoader = (data: Uint8Array) => Promise<PdfDocumentLike>;

export function sanitizePdfFilename(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = (raw || "").replace(/[\x00-\x1f\x7f]/g, "").trim();
  const parts = cleaned.split(/[/\\]+/).filter((p) => p && p !== "." && p !== "..");
  const basename = (parts[parts.length - 1] ?? "").slice(0, 120).trim();
  return basename || "attachment.pdf";
}

function hasPdfMagicBytes(buf: ArrayBuffer): boolean {
  const slice = new Uint8Array(buf, 0, Math.min(buf.byteLength, 1024));
  let header = "";
  for (let i = 0; i < slice.length; i++) {
    header += String.fromCharCode(slice[i]);
  }
  return header.trimStart().startsWith("%PDF-");
}

function extractPageTextFromItems(items: PdfTextItemLike[]): string {
  const lines: string[] = [];
  let currentLine = "";
  let lastY: number | null = null;

  for (const item of items) {
    const str = typeof item.str === "string" ? item.str : "";
    const y =
      Array.isArray(item.transform) && typeof item.transform[5] === "number"
        ? item.transform[5]
        : null;

    if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && currentLine.trim()) {
      lines.push(currentLine.replace(/[ \t]+/g, " ").trim());
      currentLine = "";
    }

    if (str) {
      if (currentLine && !currentLine.endsWith(" ") && !str.startsWith(" ")) {
        currentLine += " ";
      }
      currentLine += str;
    }

    if (item.hasEOL) {
      lines.push(currentLine.replace(/[ \t]+/g, " ").trim());
      currentLine = "";
      lastY = null;
    } else if (y !== null) {
      lastY = y;
    }
  }

  if (currentLine.trim()) {
    lines.push(currentLine.replace(/[ \t]+/g, " ").trim());
  }

  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function defaultLoadPdfDocument(data: Uint8Array): Promise<PdfDocumentLike> {
  const [pdfjs, workerMod] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  if (pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
  }
  const loadingTask = pdfjs.getDocument({ data });
  return (await loadingTask.promise) as unknown as PdfDocumentLike;
}

export async function extractPdfAttachment(
  file: { name: string; size: number; type?: string; arrayBuffer: () => Promise<ArrayBuffer> },
  loader?: PdfDocumentLoader,
): Promise<ExtractedPdfAttachment> {
  const lowerName = (file.name || "").toLowerCase();
  const mime = (file.type || "").toLowerCase();
  const isPdfExt = lowerName.endsWith(".pdf");
  const isPdfMime = mime === "application/pdf" || mime === "application/x-pdf";

  if (!isPdfExt && !isPdfMime) {
    throw new Error("Please choose a PDF file (.pdf).");
  }
  if (mime && !isPdfMime && mime !== "application/octet-stream" && !isPdfExt) {
    throw new Error("Please choose a PDF file (.pdf).");
  }
  if (file.size <= 0) {
    throw new Error("This PDF file is empty.");
  }
  if (file.size > MAX_PDF_BYTES) {
    throw new Error("PDF file is too large. Maximum size is 5 MB.");
  }

  const buffer = await file.arrayBuffer();
  if (!hasPdfMagicBytes(buffer)) {
    throw new Error("This file is not a valid PDF document.");
  }

  let doc: PdfDocumentLike;
  try {
    const loadFn = loader ?? defaultLoadPdfDocument;
    doc = await loadFn(new Uint8Array(buffer));
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    const name = err instanceof Error ? err.name : "";
    if (name === "PasswordException" || /password|encrypted/i.test(msg)) {
      throw new Error(
        "This PDF is password-protected. Please remove the password and try again.",
      );
    }
    throw new Error("Unable to read this PDF file. Please try another text-based PDF.");
  }

  try {
    const totalPdfPages = Math.max(1, doc.numPages || 1);
    const maxPagesToRead = Math.min(totalPdfPages, MAX_PDF_PAGES);
    let truncated = totalPdfPages > MAX_PDF_PAGES;
    const pages: AskAttachmentPage[] = [];
    let totalChars = 0;

    for (let pageNum = 1; pageNum <= maxPagesToRead; pageNum++) {
      const page = await doc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const pageText = extractPageTextFromItems(textContent.items ?? []);
      if (!pageText) continue;

      if (totalChars + pageText.length > MAX_PDF_CHARS) {
        const remaining = MAX_PDF_CHARS - totalChars;
        if (remaining > 0) {
          const clipped = pageText.slice(0, remaining).trimEnd();
          if (clipped) {
            pages.push({ page: pageNum, text: clipped });
            totalChars += clipped.length;
          }
        }
        truncated = true;
        break;
      }

      pages.push({ page: pageNum, text: pageText });
      totalChars += pageText.length;
    }

    if (pages.length === 0 || totalChars === 0) {
      throw new Error(EMPTY_PDF_TEXT_ERROR);
    }

    return {
      filename: sanitizePdfFilename(file.name),
      page_count: maxPagesToRead,
      pages,
      char_count: totalChars,
      truncated,
    };
  } finally {
    await doc.destroy?.();
  }
}
