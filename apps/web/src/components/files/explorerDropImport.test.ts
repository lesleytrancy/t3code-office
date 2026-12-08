import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { collectDroppedExternalEntries, readDroppedFileAsBase64 } from "./explorerDropImport";

describe("explorerDropImport", () => {
  it("encodes binary PDF files to base64 without corrupting non-UTF-8 bytes", async () => {
    const pdfBytes = new Uint8Array([
      0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
      0x00, 0x80, 0xfe, 0xff, 0x78, 0x9c, 0xed, 0xc1, 0x01, 0x0d,
    ]);
    const file = new File([pdfBytes], "report.pdf", { type: "application/pdf" });

    const encoded = await readDroppedFileAsBase64(file);
    const decoded = Result.getOrThrow(Base64.decode(encoded));

    expect(Array.from(decoded)).toEqual(Array.from(pdfBytes));
  });

  it("collects dropped files from DataTransfer.files fallback and preserves empty files", async () => {
    const emptyFile = new File([], "empty.bin", { type: "application/octet-stream" });
    const dataTransfer = {
      items: [],
      files: [emptyFile],
    } as unknown as DataTransfer;

    const entries = await collectDroppedExternalEntries(dataTransfer, "docs");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "file", relativePath: "docs/empty.bin" });
    expect(await readDroppedFileAsBase64(entries[0]!.file!)).toBe("");
  });
});
