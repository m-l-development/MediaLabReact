/* Kryptering på serveren med AES-256-GCM (WebCrypto, ingen avhengigheter). Brukes til Dropbox-tokenet (lagres kryptert i
   databasen) og til den kortlivede OAuth-tilstanden (state). Hovednøkkelen kommer bare fra servermiljøet og skrives aldri ut;
   egne undernøkler per formål avledes med HKDF, så samme hovednøkkel aldri brukes direkte til to ting.
   Format: v1.<iv base64url (12 byte)>.<chiffertekst+tag base64url>. AAD binder chifferteksten til eier/formål. */
const enc = new TextEncoder(), dec = new TextDecoder();

export const b64u = bytes => Buffer.from(bytes).toString('base64url');
export const fromB64u = s => new Uint8Array(Buffer.from(String(s), 'base64url'));

/* Hovednøkkel fra miljøet: 32 byte som base64/base64url (43/44 tegn) eller hex (64 tegn). Ellers null. */
export function parseKey(raw) {
  const s = String(raw || '').trim();
  let b = null;
  if (/^[0-9a-fA-F]{64}$/.test(s)) b = Buffer.from(s, 'hex');
  else if (/^[A-Za-z0-9+/_-]{43}=?$/.test(s)) b = Buffer.from(s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), 'base64url');
  return b && b.length === 32 ? new Uint8Array(b) : null;
}

const cache = new WeakMap();
/* Undernøkkel for ett formål (HKDF-SHA-256). */
export async function subKey(master, purpose) {
  let per = cache.get(master); if (!per) { per = new Map(); cache.set(master, per); }
  if (per.has(purpose)) return per.get(purpose);
  const base = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveKey']);
  const k = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('medialab'), info: enc.encode(purpose) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  per.set(purpose, k);
  return k;
}

export async function seal(key, text, aad) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, enc.encode(text));
  return 'v1.' + b64u(iv) + '.' + b64u(new Uint8Array(ct));
}

/* Gir klarteksten, eller null hvis formatet er feil, nøkkelen er feil eller AAD ikke stemmer (manipulert eller annen eier). */
export async function open(key, sealed, aad) {
  const m = /^v1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,})$/.exec(String(sealed || ''));
  if (!m) return null;
  try { return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64u(m[1]), additionalData: enc.encode(aad) }, key, fromB64u(m[2]))); }
  catch { return null; }
}
