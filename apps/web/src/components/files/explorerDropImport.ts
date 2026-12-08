import * as Base64 from "effect/encoding/Base64";

interface FileSystemEntryLike {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
}

interface FileSystemFileEntryLike extends FileSystemEntryLike {
  readonly isFile: true;
  file: (success: (file: File) => void, error?: (err: unknown) => void) => void;
}

interface FileSystemDirectoryReaderLike {
  readEntries: (
    success: (entries: FileSystemEntryLike[]) => void,
    error?: (err: unknown) => void,
  ) => void;
}

interface FileSystemDirectoryEntryLike extends FileSystemEntryLike {
  readonly isDirectory: true;
  createReader: () => FileSystemDirectoryReaderLike;
}

export interface DroppedWorkspaceEntry {
  readonly kind: "file" | "directory";
  readonly relativePath: string;
  readonly file?: File;
}

function readAllDirectoryEntries(
  reader: FileSystemDirectoryReaderLike,
): Promise<FileSystemEntryLike[]> {
  return new Promise((resolve, reject) => {
    const entries: FileSystemEntryLike[] = [];
    const readBatch = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(entries);
          return;
        }
        entries.push(...batch);
        readBatch();
      }, reject);
    };
    readBatch();
  });
}

function readEntryFile(entry: FileSystemFileEntryLike): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

async function collectFromEntry(
  entry: FileSystemEntryLike,
  parentPath: string,
  out: DroppedWorkspaceEntry[],
): Promise<void> {
  const relativePath = parentPath ? `${parentPath}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await readEntryFile(entry as FileSystemFileEntryLike);
    out.push({ kind: "file", relativePath, file });
    return;
  }
  if (entry.isDirectory) {
    out.push({ kind: "directory", relativePath });
    const dirEntry = entry as FileSystemDirectoryEntryLike;
    const children = await readAllDirectoryEntries(dirEntry.createReader());
    for (const child of children) {
      await collectFromEntry(child, relativePath, out);
    }
  }
}

export async function collectDroppedExternalEntries(
  dataTransfer: DataTransfer,
  targetDir: string,
): Promise<DroppedWorkspaceEntry[]> {
  const out: DroppedWorkspaceEntry[] = [];
  const items = Array.from(dataTransfer.items ?? []);
  const entries: FileSystemEntryLike[] = [];
  for (const item of items) {
    if (item.kind !== "file") continue;
    const webkitGetAsEntry = (
      item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntryLike | null }
    ).webkitGetAsEntry;
    const entry = typeof webkitGetAsEntry === "function" ? webkitGetAsEntry.call(item) : null;
    if (entry) {
      entries.push(entry);
    }
  }

  if (entries.length > 0) {
    for (const entry of entries) {
      await collectFromEntry(entry, targetDir, out);
    }
    return out;
  }

  for (const file of Array.from(dataTransfer.files ?? [])) {
    if (!file.name) continue;
    const relativePath = targetDir ? `${targetDir}/${file.name}` : file.name;
    out.push({ kind: "file", relativePath, file });
  }
  return out;
}

export async function readDroppedFileAsBase64(file: Blob): Promise<string> {
  return Base64.encode(new Uint8Array(await file.arrayBuffer()));
}
