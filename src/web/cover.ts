import { coverFiles } from "./cover-files";
import type { Site } from "../shared/types";

const width = 1280;
const height = 720;

// Bound the number of documents being decoded, including when scrolling rapidly.
let active = 0;
const queue = new Set<() => void>();

export async function captureCover(site: Site, signal: AbortSignal) {
  if (site.protected || site.suspended) return null;
  signal.throwIfAborted();
  if (active >= 2) {
    await new Promise<void>((resolve, reject) => {
      function abort() {
        queue.delete(start);
        reject(signal.reason);
      }
      function start() {
        queue.delete(start);
        signal.removeEventListener("abort", abort);
        resolve();
      }
      signal.throwIfAborted();
      signal.addEventListener("abort", abort, { once: true });
      queue.add(start);
    });
  }
  active++;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const source = await pageImage(site, AbortSignal.any([signal, controller.signal]));
    if (!source) return null;
    const image = new Image();
    image.src = source;
    await image.decode();
    signal.throwIfAborted();
    controller.signal.throwIfAborted();
    return thumbnail(image);
  } finally {
    clearTimeout(timer);
    controller.abort();
    active--;
    queue.values().next().value?.();
  }
}

async function pageImage(site: Site, signal: AbortSignal) {
  const { root, file, inline, styles, account } = coverFiles(site, signal);
  const html = await file("/");
  if (!html?.type.startsWith("text/html")) return null;

  // This document has no browsing context. It is never mounted, navigated to,
  // or used as an iframe. Only a rasterized image reaches the dashboard.
  const doc = document.implementation.createHTMLDocument("");
  doc.documentElement.innerHTML = account(await html.text());
  const supplied = doc.querySelector<HTMLMetaElement>('meta[name="openhtml:cover"]')?.content;
  if (supplied) {
    const screenshot = await inline(supplied);
    if (/^data:image\/(png|jpeg|webp);/i.test(screenshot)) return screenshot;
  }

  doc
    .querySelectorAll("script,iframe,frame,object,embed,base,meta,noscript,source,template,video,audio")
    .forEach((e) => e.remove());
  const elements = doc.querySelectorAll("*");
  if (elements.length > 15000) return null;
  for (const element of elements) {
    for (const name of element.getAttributeNames()) {
      if (/^(on|srcset|autofocus|loading)/i.test(name)) element.removeAttribute(name);
    }
  }

  await Promise.all(
    Array.from(doc.querySelectorAll("link, style, [style], img, image"), async (node) => {
      if (node.localName === "link") {
        const href = node.getAttribute("href");
        if (href && node.getAttribute("rel")?.toLowerCase() === "stylesheet") {
          const sheet = await file(href)?.catch(() => null);
          if (sheet?.type.startsWith("text/css")) {
            const style = doc.createElement("style");
            style.textContent = await styles(account(await sheet.text()), new URL(href, root));
            node.replaceWith(style);
          }
        }
        node.remove();
        return;
      }
      if (node.localName === "style") node.textContent = await styles(node.textContent ?? "");
      const style = node.getAttribute("style");
      if (style) node.setAttribute("style", await styles(style));
      if (node.localName === "img" || node.localName === "image") {
        const attr = node.localName === "img" ? "src" : node.hasAttribute("href") ? "href" : "xlink:href";
        const src = node.getAttribute(attr);
        if (src) node.setAttribute(attr, account(await inline(src)));
      }
    }),
  );
  signal.throwIfAborted();
  const override = doc.createElement("style");
  override.textContent =
    "body{min-height:100vh} *{animation-duration:.001s!important;animation-delay:-1s!important;transition:none!important}";
  doc.head.append(override);
  const page = new XMLSerializer().serializeToString(doc.documentElement);
  const bounds = 'width="' + width + '" height="' + height + '"';
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" ' +
    bounds +
    "><foreignObject " +
    bounds +
    ">" +
    page +
    "</foreignObject></svg>";
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

function thumbnail(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 405;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
  ctx.drawImage(image, 0, 0, image.naturalWidth * scale, image.naturalHeight * scale);
  // JS-only apps can have an entirely blank initial document.
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 4; i < pixels.length; i += 4) {
    if (pixels[i] !== pixels[0] || pixels[i + 1] !== pixels[1] || pixels[i + 2] !== pixels[2])
      return canvas.toDataURL("image/webp", 0.89);
  }
  return null;
}
