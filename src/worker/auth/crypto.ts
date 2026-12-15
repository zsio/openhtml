const encoder = new TextEncoder();
function hex(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");
}
export function randomHex(bytes = 32) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)).buffer);
}
export function randomId(size: number) {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  let result = "";
  while (result.length < size) {
    for (const b of crypto.getRandomValues(new Uint8Array(size))) {
      if (b < 248 && result.length < size) result += alphabet[b % alphabet.length];
    }
  }
  return result;
}
export async function sha256(value: string) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
export async function equal(a: string, b: string) {
  const [left, right] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

export const SESSION_SECONDS = 7 * 86400;
async function sign(secret: string, value: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}
export async function session(secret: string, origin: string) {
  const content = `${Date.now() + SESSION_SECONDS * 1000}.${randomHex(16)}`;
  return `${content}.${await sign(secret, origin + "/" + content)}`;
}
export async function verifySession(secret: string, origin: string, cookie: string) {
  const [expires, nonce, mac] = cookie.split(".");
  if (!expires || !nonce || !mac || !(Number(expires) > Date.now())) return false;
  return equal(mac, await sign(secret, `${origin}/${expires}.${nonce}`));
}
