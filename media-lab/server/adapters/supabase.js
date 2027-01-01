/* Serveradapter for Supabase (REST via fetch). ENESTE serverfil som kjenner Supabase sine endepunkter.
   Ved bytte av leverandør: ny adapter med samme metoder (se docs/architecture-and-portability.md).
   Den hemmelige nøkkelen brukes bare her og sendes bare til leverandøren. */
const BUCKET = 'ch-files', INBOX = 'ch-inbox';
export function supabaseServer(cfg, fetchFn = fetch) {
  const asServer = { apikey: cfg.secretKey, authorization: 'Bearer ' + cfg.secretKey };
  const asUser = token => ({ apikey: cfg.publishableKey, authorization: 'Bearer ' + token });
  const call = async (path, { method = 'GET', headers = {}, body, raw } = {}) => {
    const r = await fetchFn(cfg.url + path, { signal: AbortSignal.timeout(20000), method, headers: { ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}), ...headers }, body: raw ? body : body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text(); let data = null; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    if (!r.ok) { const e = new Error('backend ' + r.status); e.status = r.status; e.code = data && (data.code || data.error_code || data.error); e.dbMessage = data && typeof data === 'object' ? data.message : undefined; throw e; }
    return data;
  };
  return {
    /* Databasefunksjon som innlogget bruker (RLS og rettigheter gjelder). */
    rpcAsUser: (token, fn, args) => call('/rest/v1/rpc/' + fn, { method: 'POST', headers: asUser(token), body: args || {} }),
    /* Databasefunksjon som server (bare funksjoner som er gitt til serverrollen). */
    rpcAsServer: (fn, args) => call('/rest/v1/rpc/' + fn, { method: 'POST', headers: asServer, body: args || {} }),
    /* Innloggingskonto: { id, email, emailConfirmed }. */
    async getAuthUser(id) {
      const u = await call('/auth/v1/admin/users/' + encodeURIComponent(id), { headers: asServer });
      return { id: u.id, email: u.email || null, emailConfirmed: !!u.email_confirmed_at };
    },
    /* Sletter innloggingskontoen (ved sletting av egen konto). */
    deleteAuthUser: id => call('/auth/v1/admin/users/' + encodeURIComponent(id), { method: 'DELETE', headers: asServer }),
    /* Sender invitasjon (ny konto) eller innloggingslenke (eksisterende konto) til adressen. E-posten beviser eierskap. */
    async sendInvite(email, redirectTo) {
      const q = '?redirect_to=' + encodeURIComponent(redirectTo);
      try { await call('/auth/v1/invite' + q, { method: 'POST', headers: asServer, body: { email } }); return { kind: 'invite' }; }
      catch (e) {
        if (e.status !== 422 && e.code !== 'email_exists') throw e;
        await call('/auth/v1/otp' + q, { method: 'POST', headers: { apikey: cfg.publishableKey }, body: { email, create_user: false } });
        return { kind: 'magiclink' };
      }
    },
    /* Engangslenke uten e-post (ConnectHub sender e-posten selv). type: 'invite' (oppretter innloggingskonto ved behov),
       'magiclink' eller 'recovery'. Gir bare den hashede koden (token_hash) – den brukes i vår egen lenke og verifiseres i
       nettleseren. Finnes ikke kontoen (recovery/magiclink) eller finnes den allerede (invite), kastes feilen videre. */
    async generateLink(type, email, redirectTo) {
      const r = await call('/auth/v1/admin/generate_link', { method: 'POST', headers: asServer, body: { type, email, redirect_to: redirectTo } });
      const p = (r && r.properties) || r || {};
      if (!/^[0-9a-f]{20,}$/.test(String(p.hashed_token || ''))) { const e = new Error('generate_link'); e.code = 'link_missing'; throw e; }
      return { hashedToken: p.hashed_token, type: p.verification_type || type };
    },
    /* Fillagring (privat bøtte, bare serveren). Nøkler lages av serveren (c/<menighet>/<uuid>.<ext>). */
    storagePut: (key, bytes, mime) => call('/storage/v1/object/' + BUCKET + '/' + key, { method: 'POST', headers: { ...asServer, 'content-type': mime, 'x-upsert': 'false', 'cache-control': 'max-age=3600' }, body: bytes, raw: true }),
    async storageSign(keys, expiresIn) {
      const r = await call('/storage/v1/object/sign/' + BUCKET, { method: 'POST', headers: asServer, body: { expiresIn, paths: keys } });
      const out = {}; for (const x of r || []) if (x && x.path && x.signedURL && !x.error) out[x.path] = cfg.url + '/storage/v1' + x.signedURL;
      return out;
    },
    storageDelete: keys => call('/storage/v1/object/' + BUCKET, { method: 'DELETE', headers: asServer, body: { prefixes: keys } }),
    /* Kopi i lagringen (for Samarbeidsfiler). Originalen røres ikke. */
    storageCopy: (from, to) => call('/storage/v1/object/copy', { method: 'POST', headers: asServer, body: { bucketId: BUCKET, sourceKey: from, destinationKey: to } }),
    /* Kortlivet signert opplastingslenke (2 timer) til ÉN bestemt nøkkel; nettleseren laster opp direkte dit (store filer går
       ikke gjennom serveren). Bøtta avgjør type og maks størrelse; serveren kontrollerer innholdet etterpå (upload.finish). */
    async storageSignUpload(key) {
      const r = await call('/storage/v1/object/upload/sign/' + BUCKET + '/' + key, { method: 'POST', headers: asServer, body: {} });
      if (!r || typeof r.url !== 'string') throw Object.assign(new Error('backend sign'), { status: 502 });
      return cfg.url + '/storage/v1' + r.url;
    },
    /* Henter innholdet (bytes) – for kontroll av kopier og av filer som er lastet opp direkte (høyst 30 MB). */
    async storageGet(key) {
      const r = await fetchFn(cfg.url + '/storage/v1/object/' + BUCKET + '/' + key, { signal: AbortSignal.timeout(45000), headers: asServer });
      if (!r.ok) { const e = new Error('backend ' + r.status); e.status = r.status; throw e; }
      return new Uint8Array(await r.arrayBuffer());
    },
    /* Innloggingskonto for en Menighetsbruker: intern nøkkel (aldri e-post), bekreftet med en gang, passord hashes av
       leverandøren. Gir kontoens id. */
    async createAuthUser(email, password) {
      const u = await call('/auth/v1/admin/users', { method: 'POST', headers: asServer, body: { email, password, email_confirm: true } });
      if (!u || !u.id) throw Object.assign(new Error('create_user'), { status: 502 });
      return u.id;
    },
    /* Endrer en innloggingskonto (passord, sperring med ban_duration). */
    updateAuthUser: (id, attrs) => call('/auth/v1/admin/users/' + encodeURIComponent(id), { method: 'PUT', headers: asServer, body: attrs }),
    /* Fjerner alle totrinnsfaktorer på en innloggingskonto (Menighetsbrukeren skal ikke kunne låses med en faktor noen
       har lagt til). Gir antallet som ble fjernet. */
    async clearFactors(id) {
      const u = await call('/auth/v1/admin/users/' + encodeURIComponent(id), { headers: asServer });
      const list = (u && u.factors) || [];
      for (const f of list) await call('/auth/v1/admin/users/' + encodeURIComponent(id) + '/factors/' + encodeURIComponent(f.id), { method: 'DELETE', headers: asServer });
      return list.length;
    },
    /* Har kontoen en bekreftet totrinnsfaktor? */
    async hasFactor(id) {
      const u = await call('/auth/v1/admin/users/' + encodeURIComponent(id), { headers: asServer });
      return ((u && u.factors) || []).some(f => f.status === 'verified');
    },
    /* Innlogging med passord for en Menighetsbruker (nøkkelen slås opp på serveren). Gir leverandørens økt. */
    passwordGrant: (email, password) => call('/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: cfg.publishableKey }, body: { email, password } }),
    /* Innboksen (Menighetsbruker): egen privat bøtte med flere filtyper; samme bruk som over. */
    inboxSignUpload: async key => {
      const r = await call('/storage/v1/object/upload/sign/' + INBOX + '/' + key, { method: 'POST', headers: asServer, body: {} });
      if (!r || typeof r.url !== 'string') throw Object.assign(new Error('backend sign'), { status: 502 });
      return cfg.url + '/storage/v1' + r.url;
    },
    async inboxGet(key) {
      const r = await fetchFn(cfg.url + '/storage/v1/object/' + INBOX + '/' + key, { signal: AbortSignal.timeout(45000), headers: asServer });
      if (!r.ok) { const e = new Error('backend ' + r.status); e.status = r.status; throw e; }
      return new Uint8Array(await r.arrayBuffer());
    },
    async inboxSign(keys, expiresIn) {
      const r = await call('/storage/v1/object/sign/' + INBOX, { method: 'POST', headers: asServer, body: { expiresIn, paths: keys } });
      const out = {}; for (const x of r || []) if (x && x.path && x.signedURL && !x.error) out[x.path] = cfg.url + '/storage/v1' + x.signedURL;
      return out;
    },
    inboxDelete: keys => call('/storage/v1/object/' + INBOX, { method: 'DELETE', headers: asServer, body: { prefixes: keys } }),
    _call: call, _asServer: asServer, _asUser: asUser,
  };
}
