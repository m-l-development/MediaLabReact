/* Små Web-standard hjelpere for serverfunksjonene (Request → Response). */
const H = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

export const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: H });
export const fail = (error, status = 400) => json({ ok: false, error }, status);

/* Leser JSON med størrelsesgrense. Kaster { status, error } ved feil. */
export async function readJson(request, maxBytes = 16384) {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) throw { status: 415, error: 'content_type' };
  const len = Number(request.headers.get('content-length') || 0);
  if (len > maxBytes) throw { status: 413, error: 'too_large' };
  const text = await request.text();
  if (text.length > maxBytes) throw { status: 413, error: 'too_large' };
  try { const v = JSON.parse(text); if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0; return v; }
  catch (e) { throw { status: 400, error: 'bad_json' }; }
}

export const bearer = request => {
  const m = /^Bearer\s+([A-Za-z0-9_.-]+)$/.exec(request.headers.get('authorization') || '');
  return m ? m[1] : null;
};

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const EMAIL = /^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$/;

/* Kvotesperrene i databasen (app.upload_check) bruker samme SQLSTATE som hastighetsgrensene (54000), så meldingen skiller dem:
   «Menighetens lagringskvote er brukt opp» og «Din private kvote (50 MB) er brukt opp». Meldingen sendes aldri videre til nettleseren. */
export const QUOTA_MESSAGE = /kvote\b.*\bbrukt opp\b/i;

/* Databasefeil (PostgreSQL SQLSTATE) → HTTP-status og nøytral kode. */
export function dbError(e) {
  const code = e && e.code;
  if (code === '42501') return { status: 403, error: 'forbidden' };
  if (code === '23505') return { status: 409, error: 'conflict' };
  if (code === '54000') return QUOTA_MESSAGE.test((e && e.dbMessage) || '') ? { status: 413, error: 'quota_exceeded' } : { status: 429, error: 'rate_limited' };
  if (code === '53100') return { status: 507, error: 'storage_full' };
  if (code === 'CH001') return { status: 409, error: 'already_member_elsewhere' };   // én menighet om gangen (User/Admin)
  if (code === 'CH003') return { status: 409, error: 'last_admin' };                 // menigheten blir stående uten Admin
  if (code === 'CH004') return { status: 409, error: 'role_blocked_memberships' };   // global rolle kan ikke fjernes (flere aktive medlemskap)
  if (code === 'CH005') return { status: 409, error: 'cleanup_not_ready' };          // fil kan ikke ryddes (referanse, aktivt medlem …)
  if (code === 'CH006') return { status: 409, error: 'cleanup_changed' };            // utvalget er endret siden bekreftelsen   // samlet lagringsplass i ConnectHub er brukt opp (trinn 20)
  if (code === 'CH007') return { status: 409, error: 'group_min_members' };          // samarbeidsgruppe må ha minst to menigheter
  if (code === 'CH008') return { status: 409, error: 'group_full' };                 // høyst 20 menigheter per samarbeidsgruppe
  if (code === 'CH009') return { status: 409, error: 'group_member_exists' };        // menigheten er allerede med i gruppen
  if (code === 'CH010') return { status: 409, error: 'account_exists' };            // e-postadressen har allerede en konto
  if (code === 'CH011') return { status: 409, error: 'settings_conflict' };          // grunnoppsettet er endret av en annen bruker
  if (code === 'CH012') return { status: 409, error: 'file_in_use' };                // filen brukes i grunnoppsettet eller som logo
  if (code === 'CH013') return { status: 409, error: 'member_limit' };               // menigheten har nådd brukergrensen (docs/plan-brukergrense.md)
  if (code === 'CH020') return { status: 409, error: 'request_handled' };            // forespørselen om Admin-tilgang er allerede behandlet
  if (code === 'CH021') return { status: 403, error: 'staff_use_request' };          // Developer/Moderator får Admin-tilgang bare via forespørsel
  if (code === 'CH030') return { status: 413, error: 'too_large' };                  // fil over 30 MB (databasens grense)
  if (code === 'CH040') return { status: 409, error: 'parish_exists' };                  // menigheten har allerede en Menighetsbruker
  if (code === 'CH041') return { status: 409, error: 'username_taken' };                 // brukernavnet er i bruk
  if (code === 'CH031') return { status: 413, error: 'logo_too_large' };             // logo over 10 MB
  if (code === 'CH050') return { status: 409, error: 'project_conflict' };           // skyprosjektet er endret et annet sted (eldre versjon)
  if (code === 'CH051') return { status: 413, error: 'project_too_large' };          // skjelett eller del over 1 MB, eller prosjektet over 16 MB
  if (code === 'CH052') return { status: 409, error: 'project_limit' };              // høyst 200 skyprosjekter per bruker
  if (code === 'CH053') return { status: 409, error: 'version_limit' };              // høyst 50 navngitte versjoner per prosjekt
  if (code === 'CH054') return { status: 413, error: 'cloud_quota_user' };           // brukerens skyprosjekter har nådd 25 MB (papirkurven teller)
  if (code === 'CH055') return { status: 413, error: 'cloud_quota_church' };         // menighetens delte skyprosjekter har nådd 60 MB
  if (code === 'CH056') return { status: 507, error: 'cloud_quota_total' };          // vernet: databasen er over 420 MB
  if (code === 'CH057') return { status: 413, error: 'cloud_quota_owner' };          // eierens skykvote er full (en annen enn eieren lagrer)
  if (code === 'CH058') return { status: 409, error: 'parts_missing' };              // skyprosjektet mangler deler (send dem og prøv igjen)
  if (code === 'CH059') return { status: 409, error: 'keep_limit' };                 // høyst 30 beskyttede versjoner per prosjekt
  if (/^(53300|57014|55P03|PGRST00[0-3])$/.test(String(code))) return { status: 503, error: 'overloaded' };   // databasen har for mye å gjøre akkurat nå
  if (code === '22023' || code === '23514' || code === '22P02') return { status: 400, error: 'invalid' };
  return { status: 502, error: 'backend_error' };
}
