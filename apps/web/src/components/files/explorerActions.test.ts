import { describe, expect, it } from "vite-plus/test";

import {
  basenameOf,
  filenameStemEndIndex,
  joinExplorerRelativePath,
  parentDirectoryOf,
  resolveTargetParentDirectory,
} from "./explorerActions";

describe("explorerActions", () => {
  it("extracts parent directories and basenames", () => {
    expect(parentDirectoryOf("README.md")).toBe("");
    expect(parentDirectoryOf("src/components/Button.tsx")).toBe("src/components");
    expect(parentDirectoryOf("src/components/")).toBe("src");
    expect(basenameOf("src/components/Button.tsx")).toBe("Button.tsx");
    expect(basenameOf("src/components/")).toBe("components");
  });

  it("selects the filename stem without extension when renaming files", () => {
    expect(filenameStemEndIndex("Button.tsx", "file")).toBe(6);
    expect(filenameStemEndIndex("archive.tar.gz", "file")).toBe(11);
    expect(filenameStemEndIndex(".env", "file")).toBe(4);
    expect(filenameStemEndIndex("v1.0", "directory")).toBe(4);
  });

  it("resolves target parent directory from selected file or folder", () => {
    const kinds = new Map<string, "file" | "directory">([
      ["src", "directory"],
      ["src/index.ts", "file"],
    ]);
    expect(resolveTargetParentDirectory("src", kinds)).toBe("src");
    expect(resolveTargetParentDirectory("src/index.ts", kinds)).toBe("src");
    expect(resolveTargetParentDirectory(null, kinds)).toBe("");
  });

  it("joins and validates relative paths while rejecting traversal", () => {
    expect(joinExplorerRelativePath("", "foo.ts")).toBe("foo.ts");
    expect(joinExplorerRelativePath("src", "utils/bar.ts")).toBe("src/utils/bar.ts");
    expect(joinExplorerRelativePath("src", "/nested\\baz.ts/")).toBe("src/nested/baz.ts");
    expect(joinExplorerRelativePath("src", "")).toBeNull();
    expect(joinExplorerRelativePath("src", "../escape.ts")).toBeNull();
    expect(joinExplorerRelativePath("", "./dot.ts")).toBeNull();
  });
});
