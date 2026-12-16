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
// Hosted Workers cap PBKDF2 at 100,000 iterations per call. Local workerd can allow more.
async function derivePassword(password: string, salt: string, iterations: number) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", iterations, salt: encoder.encode(salt) },
    key,
    256,
  );
  return salt + "." + hex(bits);
}

export async function passwordHash(password: string) {
  return "100000." + (await derivePassword(password, randomHex(16), 100000));
}

export async function verifyPassword(password: string, stored: string) {
  if (/^100000\.[a-f0-9]{32}\.[a-f0-9]{64}$/.test(stored)) {
    const [, salt = ""] = stored.split(".");
    return equal("100000." + (await derivePassword(password, salt, 100000)), stored);
  }
  // Legacy local accounts used an unversioned salt.digest with 600,000 iterations.
  if (!/^[a-f0-9]{32}\.[a-f0-9]{64}$/.test(stored)) return false;
  return equal(await derivePassword(password, stored.slice(0, 32), 600000), stored);
}
