export interface UploadFile {
  path: string;
  file: File;
}
export function fromPicker(list: FileList) {
  return Array.from(list, (file) => ({ path: file.webkitRelativePath || file.name, file }));
}

async function walk(entry: FileSystemEntry): Promise<UploadFile[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    );
    return [{ path: entry.fullPath.replace(/^\/+/, ""), file }];
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const entries: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (!batch.length) break;
    entries.push(...batch);
  }
  return (await Promise.all(entries.map(walk))).flat();
}
export async function fromDrop(data: DataTransfer) {
  const entries = Array.from(data.items, (item) => item.webkitGetAsEntry?.()).filter((e) => e != null);
  return entries.length ? (await Promise.all(entries.map(walk))).flat() : fromPicker(data.files);
}

// Compose a known-length TAR Blob from File references without copying file contents into JS.
const encoder = new TextEncoder();
function header(name: string, size: number, type: "x" | "0"): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(512);
  const set = (offset: number, value: string) => bytes.set(encoder.encode(value), offset);
  set(0, name);
  set(100, "0000644\0" + "0000000\0" + "0000000\0");
  set(124, size.toString(8).padStart(11, "0") + "\0" + "00000000000\0");
  set(148, "        " + type);
  set(257, "ustar\0" + "00");
  const checksum = bytes.reduce((sum, b) => sum + b, 0);
  set(148, checksum.toString(8).padStart(6, "0") + "\0 ");
  return bytes;
}
export function pack(files: UploadFile[]) {
  const first = files[0];
  if (!first) throw new Error("没有可上传的文件");
  if (files.length === 1 && !first.path.includes("/")) {
    if (!/\.(html?|zip|tar|tar\.gz|tgz)$/i.test(first.path))
      throw new Error("请选择 HTML 文件、TAR、ZIP 或静态目录");
    return first.file;
  }
  const parts: BlobPart[] = [];
  const pad = (size: number) => new Uint8Array((512 - (size % 512)) % 512);
  for (const { path, file } of files) {
    let name = path;
    if (encoder.encode(path).length > 100 || /[^\x20-\x7e]/.test(path)) {
      const value = " path=" + path + "\n";
      const size = encoder.encode(value).length;
      let length = size + 1;
      while (length !== size + String(length).length) length = size + String(length).length;
      parts.push(header("PaxHeader", length, "x"), String(length) + value, pad(length));
      name = "PaxFile";
    }
    parts.push(header(name, file.size, "0"), file, pad(file.size));
  }
  return new Blob([...parts, new Uint8Array(1024)], { type: "application/x-tar" });
}
