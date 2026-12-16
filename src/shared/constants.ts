export const TTL_SECONDS = { "1h": 3600, "24h": 86400, "7d": 604800, "30d": 2592000, never: 0 };
export const TTL_LABELS = { "1h": "1 小时", "24h": "24 小时", "7d": "7 天", "30d": "30 天", never: "永久" };
export const TTLS = ["1h", "24h", "7d", "30d", "never"] as const;
export const RESERVED = new Set([
  "drop",
  "admin",
  "www",
  "api",
  "auth",
  "static",
  "assets",
  "mail",
  "login",
  "devices",
  "approve",
  "settings",
  "ftp",
  "smtp",
  "imap",
  "ns1",
  "ns2",
  "localhost",
]);
export const SLUG = /^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/;
export const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export const CODE = /^[A-Z2-9]{4}-[A-Z2-9]{4}$/;
export const MIB = 1024 * 1024;
export const MAX_ZIP_MB = 32;
export const INSTALL = "npx skills add zsio/openhtml --skill openhtml -g";

const mime: Record<string, string> = {
  html: "text/html",
  htm: "text/html",
  xhtml: "application/xhtml+xml",
  js: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  css: "text/css",
  json: "application/json",
  map: "application/json",
  webmanifest: "application/manifest+json",
  svg: "image/svg+xml",
  xml: "application/xml",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  vtt: "text/vtt",
  yaml: "application/yaml",
  yml: "application/yaml",
  rss: "application/rss+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  ico: "image/x-icon",
  bmp: "image/bmp",
  apng: "image/apng",
  tif: "image/tiff",
  tiff: "image/tiff",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
  wasm: "application/wasm",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  ogv: "video/ogg",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  flac: "audio/flac",
  aac: "audio/aac",
  opus: "audio/opus",
  m3u8: "application/vnd.apple.mpegurl",
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  zip: "application/zip",
  gz: "application/gzip",
};
export function contentType(path: string) {
  const ext = path.split(".").pop()!.toLowerCase();
  const type = Object.hasOwn(mime, ext) ? mime[ext]! : "application/octet-stream";
  return /^(text\/|.*(?:json|xml|yaml)$)/.test(type) ? type + "; charset=utf-8" : type;
}
