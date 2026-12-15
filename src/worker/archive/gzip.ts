import { badArchive } from "./sanitize";

// Keep only the end of the compressed stream. bsdtar pads stdout to 10 KiB
// blocks. With workerd's trailing-data check disabled we still require a
// complete little-endian ISIZE followed exclusively by zero padding.
export class GzipFooter {
  private tail = new Uint8Array(16384);
  private offset = 0;
  append = (chunk: Uint8Array) => {
    const size = this.tail.length;
    const end = this.offset % size;
    if (chunk.length >= size) {
      this.tail.set(chunk.subarray(chunk.length - size));
      this.offset = size;
    } else {
      this.tail.set(chunk.subarray(0, size - end), end);
      if (chunk.length > size - end) this.tail.set(chunk.subarray(size - end));
      this.offset += chunk.length;
    }
  };
  check(length: number) {
    const size = this.tail.length;
    const last = (i: number) => this.tail[(this.offset - 1 - i + size) % size]!;
    const max = Math.min(size, this.offset) - 4;
    for (let i = 0; i <= max; i++) {
      const value = ((last(i) << 24) | (last(i + 1) << 16) | (last(i + 2) << 8) | last(i + 3)) >>> 0;
      if (value === length) return;
      if (last(i)) break;
    }
    badArchive("gzip 尾部损坏或内容不完整");
  }
}
