/* «Hvem er jeg» – egen bruker, aktive roller og menigheter (public.whoami() i databasen). null = ikke koblet/deaktivert. */
import { data } from '../port.js';
import { withTimeout } from '../timeout.js';

export async function whoami() {
  const r = await withTimeout(data().rpc('whoami'), 20000);
  return r || null;
}

/* Etter at totrinn er nullstilt: 'enroll' (sett opp ny app), 'password' (logg inn med passord først), 'blocked' (må nullstilles på nytt) eller 'ok'. */
export const mfaRecoveryState = () => withTimeout(data().rpc('mfa_recovery_state'), 10000);

/* Ubrukte reservekoder (bare Developer med totrinn i økten, ellers null). */
export async function recoveryCodesLeft() { const n = await withTimeout(data().rpc('recovery_codes_left'), 10000); return typeof n === 'number' ? n : null; }

/* Menighetsbrukerens egen status (også når tilgangen er sperret, f.eks. passordet må byttes). null = ikke Menighetsbruker. */
export async function parishSelf() { return (await withTimeout(data().rpc('parish_self'), 20000)) || null; }

export const hasRole = (me, role, churchId) => !!me && (me.roles || []).some(r => r.role === role && (churchId == null || r.church_id === churchId));
/* Roller med MFA-krav (Developer og Moderator). */
export const isStaff = me => hasRole(me, 'developer') || hasRole(me, 'moderator');
export const isDeveloper = me => hasRole(me, 'developer');
/* Samarbeidsansvarlig: Moderator, eller Developer for teknisk tilgang. */
export const isCollabAdmin = me => hasRole(me, 'moderator') || hasRole(me, 'developer');
export const isChurchAdmin = (me, churchId) => hasRole(me, 'church_admin', churchId);
/* Viser admin-inngangen: stab eller admin i minst én menighet. (Rettighetene håndheves uansett av databasen.) */
export const canAdmin = me => isStaff(me) || hasRole(me, 'church_admin');
