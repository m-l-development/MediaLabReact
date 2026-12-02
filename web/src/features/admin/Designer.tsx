import { isInternalKey } from '../../domain/account'
import { isDesigner } from '../../services/admin'
import { useAdmin } from './context'
import { Badge, Btn } from './ui'

/**
 * «Designer» (tillatelsen brand_profile_edit, migreringen 20261203120000): kan opprette og endre merkevareprofilen i
 * én menighet, ingen andre Admin-rettigheter. Admin i menigheten gir og fjerner den. Databasen avgjør og loggfører alt;
 * grensesnittet viser bare merket og knappene der de gir mening.
 */
export function DesignerBadge({ churchId, userId }: { churchId: string; userId: string }) {
  const { d, t } = useAdmin()
  return isDesigner(d.perms, churchId, userId) ? <span data-ch-designer={userId}><Badge tone="role">{t('Designer')}</Badge></span> : null
}

/** Gi / fjern Designer. Bare for Admin i menigheten, bare aktive medlemmer, ikke deg selv og ikke Menighetsbrukeren. */
export function DesignerToggle({ churchId, userId, email, active }: { churchId: string; userId: string; email: string | undefined; active: boolean }) {
  const { d, me, adminOf, act, say, reload, admin, t } = useAdmin()
  const on = isDesigner(d.perms, churchId, userId)
  if (!adminOf.includes(churchId) || userId === me.id || (email && isInternalKey(email)) || (!active && !on)) return null
  const run = act(async () => {
    await admin.setChurchPermission(churchId, userId, !on)
    say(t(on ? 'Designer-tillatelsen er fjernet.' : 'Brukeren er nå Designer og kan redigere merkevareprofilen.'))
    await reload()
  })
  return (
    <Btn small onClick={run} data-ch-designer-toggle={on ? 'off' : 'on'} title={t('Designer kan bare opprette og endre merkevareprofilen, ingen andre Admin-rettigheter.')}>
      {t(on ? 'Fjern Designer' : 'Gjør til Designer')}
    </Btn>
  )
}
