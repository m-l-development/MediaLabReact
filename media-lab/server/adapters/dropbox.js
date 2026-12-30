/* Serveradapter for Dropbox (HTTP API v2 via fetch). ENESTE serverfil som kjenner Dropbox sine endepunkter.
   App-hemmeligheten brukes bare her og sendes bare til Dropbox (tokenendepunktet). Ingen tokener logges.
   Feil kastes som { status, error, retryAfter? } med nøytrale koder (se handlers/dropbox.js). */
export const AUTHORIZE_URL = 'https://www.dropbox.com/oauth2/authorize';
const API = 'https://api.dropboxapi.com', CONTENT = 'https://content.dropboxapi.com';
/* Minste nødvendige tilganger (app-typen «App folder»: bare /Apps/<appnavn>). */
export const SCOPES = 'files.content.read files.content.write files.metadata.read account_info.read';

const err = (status, error, extra = {}) => Object.assign(new Error(error), { status, error, ...extra });

/* Dropbox-svar → nøytral feil. 409 har error_summary (f.eks. «path/not_found/..»). */
async function failure(r) {
  let body = null; try { body = await r.json(); } catch { /* ikke JSON */ }
  const summary = String((body && (body.error_summary || body.error)) || '');
  if (r.status === 429) {
    const ra = Number(r.headers.get('retry-after')) || Number(body && body.error && body.error.retry_after) || 5;
    return err(429, 'dropbox_rate_limited', { retryAfter: Math.min(Math.max(Math.ceil(ra), 1), 3600) });
  }
  if (r.status === 401) return err(401, 'dropbox_token', { summary });     // utløpt eller tilbakekalt tilgangstoken
  if (r.status === 400 && /invalid_grant/.test(summary)) return err(401, 'dropbox_reauth');   // fornyelsestokenet virker ikke lenger
  if (r.status === 409) {
    if (/not_found/.test(summary)) return err(404, 'dropbox_not_found');
    if (/insufficient_space/.test(summary)) return err(507, 'dropbox_full');
    if (/malformed_path|disallowed_name|restricted_content/.test(summary)) return err(400, 'invalid');
    if (/reset/.test(summary)) return err(409, 'dropbox_cursor_reset');
    return err(409, 'dropbox_conflict');
  }
  if (r.status >= 500) return err(502, 'dropbox_unavailable');
  return err(502, 'dropbox_error');
}

export function dropboxClient(cfg, fetchFn = fetch) {
  const basic = 'Basic ' + Buffer.from(cfg.appKey + ':' + cfg.appSecret).toString('base64');
  const req = async (url, init, timeout = 20000) => {
    let r;
    try { r = await fetchFn(url, { ...init, signal: AbortSignal.timeout(timeout) }); }
    catch (e) { throw e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? err(504, 'upstream_timeout') : err(502, 'dropbox_unavailable'); }
    if (!r.ok) throw await failure(r);
    return r;
  };
  const token = async form => (await req(API + '/oauth2/token', { method: 'POST', headers: { authorization: basic, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() })).json();
  const rpc = async (access, path, body) => {
    const r = await req(API + '/2/' + path, { method: 'POST', headers: { authorization: 'Bearer ' + access, ...(body === null ? {} : { 'content-type': 'application/json' }) }, body: body === null ? undefined : JSON.stringify(body) });
    const text = await r.text(); return text ? JSON.parse(text) : null;
  };
  return {
    authorizeUrl: ({ state, challenge, redirectUri }) => AUTHORIZE_URL + '?' + new URLSearchParams({
      client_id: cfg.appKey, response_type: 'code', token_access_type: 'offline', redirect_uri: redirectUri,
      state, code_challenge: challenge, code_challenge_method: 'S256', scope: SCOPES,
    }).toString(),
    /* Kode → { access_token, expires_in, refresh_token, account_id }. */
    exchange: (code, verifier, redirectUri) => token({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri }),
    /* Nytt tilgangstoken fra fornyelsestokenet → { access_token, expires_in }. */
    refresh: refreshToken => token({ grant_type: 'refresh_token', refresh_token: refreshToken }),
    /* Trekker tilbake tilgangstokenet og fornyelsestokenet det kom fra. */
    revoke: access => rpc(access, 'auth/token/revoke', null),
    account: access => rpc(access, 'users/get_current_account', null),
    list: (access, path, limit) => rpc(access, 'files/list_folder', { path, limit, include_media_info: false, include_deleted: false }),
    listMore: (access, cursor) => rpc(access, 'files/list_folder/continue', { cursor }),
    tempLink: (access, path) => rpc(access, 'files/get_temporary_link', { path }),
    uploadLink: (access, path, duration) => rpc(access, 'files/get_temporary_upload_link', { commit_info: { path, mode: 'add', autorename: true, mute: false }, duration }),
    /* Overskriver aldri: finnes navnet fra før, svarer Dropbox med konflikt (dropbox_conflict). */
    createFolder: (access, path) => rpc(access, 'files/create_folder_v2', { path, autorename: false }),
    move: (access, from, to) => rpc(access, 'files/move_v2', { from_path: from, to_path: to, autorename: false }),
    /* Legger filen eller mappen (med innhold) i Dropbox sine slettede filer. */
    remove: (access, path) => rpc(access, 'files/delete_v2', { path }),
    /* Miniatyrbilder (opptil 25) som base64 i JSON fra content-endepunktet. */
    thumbs: async (access, paths) => {
      const r = await req(CONTENT + '/2/files/get_thumbnail_batch', { method: 'POST', headers: { authorization: 'Bearer ' + access, 'content-type': 'application/json' },
        body: JSON.stringify({ entries: paths.map(path => ({ path, format: 'jpeg', size: 'w128h128', mode: 'fitone_bestfit' })) }) }, 30000);
      return r.json();
    },
  };
}
