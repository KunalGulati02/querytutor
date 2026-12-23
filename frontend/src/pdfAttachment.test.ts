import { describe, expect, it } from "vitest";
import {
  EMPTY_PDF_TEXT_ERROR,
  MAX_PDF_BYTES,
  MAX_PDF_CHARS,
  MAX_PDF_PAGES,
  extractPdfAttachment,
  sanitizePdfFilename,
  type PdfDocumentLoader,
} from "./pdfAttachment";

function makeFakeFile(
  name: string,
  content: string | Uint8Array,
  options: { size?: number; type?: string } = {},
) {
  const bytes =
    typeof content === "string" ? new TextEncoder().encode(content) : content;
  return {
    name,
    size: options.size ?? bytes.byteLength,
    type: options.type ?? "application/pdf",
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
}

function makeMockLoader(
  pagesText: string[],
): PdfDocumentLoader {
  return async () => ({
    numPages: pagesText.length,
    getPage: async (pageNum: number) => ({
      getTextContent: async () => ({
        items: [{ str: pagesText[pageNum - 1] ?? "", hasEOL: true }],
      }),
    }),
  });
}

describe("pdfAttachment", () => {
  it("sanitizes filenames matching backend rules", () => {
    expect(sanitizePdfFilename("../../\x00lab3.pdf\n")).toBe("lab3.pdf");
    expect(sanitizePdfFilename("C:\\Users\\test\\hw1.pdf")).toBe("hw1.pdf");
    expect(sanitizePdfFilename("/../   ")).toBe("attachment.pdf");
    expect(sanitizePdfFilename("a".repeat(150) + ".pdf")).toHaveLength(120);
  });

  it("rejects non-PDF files, > 5 MB files, and invalid magic bytes", async () => {
    await expect(
      extractPdfAttachment(
        makeFakeFile("notes.txt", "hello", { type: "text/plain" }),
        makeMockLoader(["hello"]),
      ),
    ).rejects.toThrow("Please choose a PDF file");

    await expect(
      extractPdfAttachment(
        makeFakeFile("huge.pdf", "%PDF-1.4\n", { size: MAX_PDF_BYTES + 1 }),
        makeMockLoader(["SELECT 1;"]),
      ),
    ).rejects.toThrow("Maximum size is 5 MB");

    await expect(
      extractPdfAttachment(
        makeFakeFile("renamed.pdf", "NOT A PDF FILE"),
        makeMockLoader(["SELECT 1;"]),
      ),
    ).rejects.toThrow("not a valid PDF document");
  });

  it("rejects empty/scanned PDFs and password-protected PDFs cleanly", async () => {
    await expect(
      extractPdfAttachment(
        makeFakeFile("scanned.pdf", "%PDF-1.4\n"),
        makeMockLoader(["   ", ""]),
      ),
    ).rejects.toThrow(EMPTY_PDF_TEXT_ERROR);

    const lockedLoader: PdfDocumentLoader = async () => {
      const err = new Error("No password given");
      err.name = "PasswordException";
      throw err;
    };
    await expect(
      extractPdfAttachment(
        makeFakeFile("locked.pdf", "%PDF-1.4\n"),
        lockedLoader,
      ),
    ).rejects.toThrow("password-protected");
  });

  it("truncates > 15 pages and > 12,000 combined characters cleanly", async () => {
    const twentyPages = Array.from({ length: 20 }, (_, idx) => `Page ${idx + 1} SELECT 1;`);
    const resPages = await extractPdfAttachment(
      makeFakeFile("long.pdf", "%PDF-1.4\n"),
      makeMockLoader(twentyPages),
    );
    expect(resPages.page_count).toBe(MAX_PDF_PAGES);
    expect(resPages.pages).toHaveLength(MAX_PDF_PAGES);
    expect(resPages.truncated).toBe(true);

    const bigPages = ["x".repeat(7000), "y".repeat(7000)];
    const resChars = await extractPdfAttachment(
      makeFakeFile("dense.pdf", "%PDF-1.4\n"),
      makeMockLoader(bigPages),
    );
    expect(resChars.char_count).toBe(MAX_PDF_CHARS);
    expect(resChars.truncated).toBe(true);
    expect(resChars.pages).toHaveLength(2);
  });
});
