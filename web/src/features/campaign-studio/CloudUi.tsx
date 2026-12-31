'use no memo'
import { useEffect, useRef, useState } from 'react'
import { activeChurch } from '../../services/shared-setup'
import { useServices } from '../../app/services'
import type { CloudMember, CloudPrincipal, CloudProjectMeta, CloudShareRole, CloudVersionMeta } from '../../services/cloud-projects'
import type { Peer } from '../../services/shares'
import { useStore } from '../../shared/lib/store'
import type { CampaignCloud, CloudState, CloudStatus } from './cloud'
import type { CampaignController } from './controller'
import type { Phrase, Tx } from './texts'
import { Modal } from './ui'
import { Icon } from '../../shared/ui/Icon'
import s from './CampaignStudio.module.css'

const LABEL: Record<CloudStatus, Phrase> = {
  none: 'Lagre i skyen …', waiting: 'Venter på opplasting', saving: 'Laster opp …', synced: 'Lagret i skyen', offline: 'Uten nett – lagret her', busy: 'Skyen er opptatt – lagret her',
  error: 'Skylagringen feilet', conflict: 'Må velges: endret to steder', deleted: 'Slettet i skyen', lost: 'Ikke lenger delt med deg', newer: 'Krever nyere versjon',
}
const GROUPS: [CloudPrincipal, Phrase][] = [['role:church_admin', 'Alle Admin'], ['perm:brand_profile_edit', 'Alle Designere']]
const when = (d: string) => new Date(d).toLocaleString('nb-NO', { dateStyle: 'short', timeStyle: 'short' })
const mb = (n: number) => (n / 1048576).toLocaleString('nb-NO', { maximumFractionDigits: 1 })

function useChurch() {
  const { auth } = useServices()
  const st = useStore(auth.state)
  return activeChurch(st.status === 'ready' ? st.me : null)
}

/** Knappen i kampanjens topplinje: status, og veien til deling, versjoner og bilder. */
export function CloudButton({ c, cloud, tx }: { c: CampaignController; cloud: CampaignCloud; tx: Tx }) {
  const C = useStore(cloud.state)
  if (!C.on) return null
  const st: CloudStatus = C.link ? C.status : 'none'
  return (
    <button type="button" className={s.ghost} onClick={() => c.set({ dialog: { kind: 'cloud' } })} data-cs-cloud={C.link ? (st === 'none' ? 'waiting' : st) : 'none'}>
      <Icon name="cloud" size={16} /> {tx(C.link && st === 'none' ? 'Venter på opplasting' : LABEL[st])}
    </button>
  )
}

/** Det brukeren må vite om den åpne kampanjen: bare lesetilgang, slettet i skyen, feil og manglende bilder. */
export function CloudNotices({ c, cloud, tx, readOnly }: { c: CampaignController; cloud: CampaignCloud; tx: Tx; readOnly: boolean }) {
  const C = useStore(cloud.state)
  if (!C.on || !C.link) return null
  const gone = C.status === 'deleted' || C.status === 'lost'
  async function copy() {
    const id = c.openId
    if (!id) return
    const n = await c.duplicate(id)
    await c.close()
    await c.open(n)
  }
  async function removeHere() {
    const id = c.openId
    if (!id || !window.confirm(tx('Slette kampanjen på denne enheten? Dette kan ikke angres.'))) return
    const cid = C.link?.id
    await c.close()
    await c.remove(id)
    if (cid) await cloud.sync.forget(cid)
  }
  return (
    <>
      {gone && (
        <div className={s.bulk} role="status" data-cs-cloud-gone={C.status}>
          <span className={s.fill}>{C.status === 'deleted' ? tx('Slettet i skyen av {name}. Kampanjen ligger fortsatt på denne enheten.', { name: C.by ?? tx('en annen') }) : tx('Kampanjen er ikke lenger delt med deg, eller den er slettet for godt. Den ligger fortsatt på denne enheten.')}</span>
          <button type="button" className={s.primary} disabled={C.busy} onClick={() => void cloud.keepLocal()} data-cs-cloud-keep="">{tx('Behold her som egen kampanje')}</button>
          <button type="button" className={s.danger} disabled={C.busy} onClick={() => void removeHere()} data-cs-cloud-remove-here="">{tx('Slett her også')}</button>
        </div>
      )}
      {C.status === 'newer' && <div className={s.bulk} role="status"><span>{tx('Kampanjen er lagret med en nyere versjon av MediaLab. Last siden på nytt for å hente den. Endringene dine er trygge på denne enheten.')}</span></div>}
      {C.status === 'error' && (
        <div className={s.bulk} role="alert" data-cs-cloud-error="">
          <span className={s.fill}>{tx(C.error as Phrase)}</span>
          <button type="button" className={s.ghost} onClick={() => void cloud.run()}>{tx('Prøv igjen')}</button>
        </div>
      )}
      {readOnly && !gone && (
        <div className={s.bulk} role="status" data-cs-readonly="">
          <span className={s.fill}>{tx('Du kan se denne kampanjen, men ikke redigere den.')}</span>
          <button type="button" className={s.primary} onClick={() => void copy()} data-cs-cloud-copy="">{tx('Lagre en kopi')}</button>
        </div>
      )}
      <MissingImages C={C} cloud={cloud} tx={tx} />
    </>
  )
}

function MissingImages({ C, cloud, tx }: { C: CloudState; cloud: CampaignCloud; tx: Tx }) {
  const input = useRef<HTMLInputElement>(null)
  if (!C.missing.length) return null
  const names = C.missing.slice(0, 5).map((m) => m.entry?.name ?? tx('ukjent bilde')).join(', ') + (C.missing.length > 5 ? ' …' : '')
  return (
    <div className={s.bulk} role="status" data-cs-missing={C.missing.length}>
      <span className={s.fill}><b>{tx('{n} bilder mangler på denne enheten: {names}', { n: C.missing.length, names })}</b><br />{tx('Bildene ligger bare på PC-en der kampanjen ble laget. Be den som laget den, legge dem i Fellesmappe, eller velg de samme filene her.')}</span>
      <button type="button" className={s.ghost} disabled={C.busy} onClick={() => input.current?.click()}>{tx('Velg filer …')}</button>
      <input ref={input} type="file" hidden multiple accept="image/*" data-cs-relink="" onChange={(e) => {
        const f = [...(e.target.files ?? [])]
        e.target.value = ''
        if (f.length) void cloud.relink(f)
      }} />
    </div>
  )
}

export function CloudDialog({ c, cloud, tx }: { c: CampaignController; cloud: CampaignCloud; tx: Tx }) {
  const C = useStore(cloud.state)
  const church = useChurch()
  const close = () => c.set({ dialog: null })
  if (!C.link) {
    return (
      <Modal label={tx('Lagre i skyen')} onClose={close}>
        <p className={s.note}>{tx('Kampanjen lagres i skyen, så du kan åpne den på en annen PC og dele den med andre i menigheten. Den lagres fortsatt på denne enheten også.')}</p>
        <p className={s.note}>{church ? `${tx('Hører til {church}.', { church: church.name })} ` : ''}{tx('Bare du ser den til du deler den.')}</p>
        {C.listError && <p role="alert">{tx(C.listError as Phrase)}</p>}
        <div className={s.modalFoot}>
          <button type="button" className={s.ghost} onClick={close}>{tx('Avbryt')}</button>
          <button type="button" className={s.primary} autoFocus disabled={C.busy} onClick={() => void cloud.save(church?.id ?? null)} data-cs-cloud-save="">{tx(C.busy ? 'Laster opp …' : 'Lagre i skyen')}</button>
        </div>
      </Modal>
    )
  }
  return <LinkedDialog key={C.link.id} id={C.link.id} C={C} cloud={cloud} tx={tx} onClose={close} />
}

function LinkedDialog({ id, C, cloud, tx, onClose }: { id: string; C: CloudState; cloud: CampaignCloud; tx: Tx; onClose: () => void }) {
  const { shares, auth } = useServices()
  const st = useStore(auth.state)
  const myId = st.status === 'ready' ? (st.me?.id ?? '') : ''
  const [meta, setMeta] = useState<CloudProjectMeta | null>(null)
  const [members, setMembers] = useState<CloudMember[]>([])
  const [peers, setPeers] = useState<Peer[]>([])
  const [versions, setVersions] = useState<CloudVersionMeta[]>([])
  const [who, setWho] = useState('')
  const [role, setRole] = useState<CloudShareRole>('viewer')
  const [name, setName] = useState('')

  async function load() {
    const [m, v] = await Promise.all([cloud.svc.get(id), cloud.svc.versions(id)])
    setMeta(m)
    setVersions(v)
    setMembers(m ? await cloud.svc.members(id) : [])
    if (m?.role === 'owner' && m.church_id && shares) setPeers(await shares.peers(m.church_id).catch(() => []))
  }
  // ikke som en handling: «Lagre i skyen» kan fortsatt være i gang når dialogen bytter innhold
  const reload = () => void load().catch((e: unknown) => cloud.fail(e))
  useEffect(() => {
    reload()
    // lastes når dialogen åpnes (og etter hver handling)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  const act = (fn: () => Promise<unknown>) => void cloud.action(async () => {
    await fn()
    await load()
  })
  const owner = meta?.role === 'owner'
  const edits = owner || meta?.role === 'editor'
  const label = (m: CloudMember) => (m.principal ? tx(GROUPS.find((g) => g[0] === m.principal)?.[1] ?? 'Alle Admin') : (m.name ?? '–'))
  const target = (m: CloudMember) => (m.principal ? { principal: m.principal } : { userId: m.user_id as string })
  const free = peers.filter((p) => p.id !== meta?.owner && !members.some((m) => m.user_id === p.id))
  return (
    <Modal label={tx('Kampanjen i skyen')} onClose={onClose} wide>
      <p className={s.note} data-cs-cloud-status={C.status}><Icon name="cloud" size={16} className={s.inlineIcon ?? ''} /> {tx(LABEL[C.status])}{meta ? ` · ${tx('Eier: {name}', { name: meta.owner_name })}` : ''}</p>
      {C.listError && <p role="alert" data-cs-cloud-msg="">{tx(C.listError as Phrase)}</p>}

      <h3>{tx('Deling')}</h3>
      {meta && !meta.church_id && <p className={s.note}>{tx('Kampanjen hører ikke til en menighet og kan ikke deles.')}</p>}
      {meta && !owner && <p className={s.note}>{tx('Bare eieren kan dele kampanjen.')}</p>}
      {meta?.church_id && (owner || (meta.role === 'admin' && meta.shared)) && (
        <label className={s.check}>
          <input type="checkbox" checked={meta.shared} disabled={C.busy} onChange={(e) => { const on = e.target.checked; act(() => cloud.svc.share(id, on)) }} data-cs-share-all="" />
          <span>{tx('Hele menigheten kan se')}</span>
        </label>
      )}
      {(owner || meta?.role === 'admin') && (
        <ul className={s.verList} data-cs-members="">
          {members.map((m) => (
            <li key={m.user_id ?? m.principal}>
              <b>{label(m)}</b>
              <span className={s.rowWrap}>
                {owner
                  ? <select value={m.role} disabled={C.busy} aria-label={label(m)} onChange={(e) => { const r = e.target.value as CloudShareRole; act(() => cloud.svc.setMember(id, target(m), r)) }}>
                    <option value="viewer">{tx('Kan se')}</option><option value="editor">{tx('Kan redigere')}</option>
                  </select>
                  : <span>{tx(m.role === 'editor' ? 'Kan redigere' : 'Kan se')}</span>}
                <button type="button" className={s.ghost} disabled={C.busy} onClick={() => act(() => cloud.svc.setMember(id, target(m), null))} data-cs-member-remove={label(m)}>{tx('Fjern')}</button>
              </span>
            </li>
          ))}
          {!members.length && <li className={s.note}>{tx('Ikke delt med noen ennå.')}</li>}
        </ul>
      )}
      {owner && meta?.church_id && (
        <div className={s.rowWrap}>
          <select className={s.grow} value={who} aria-label={tx('Del med')} onChange={(e) => setWho(e.target.value)} data-cs-share-who="">
            <option value="">{tx('Velg person eller gruppe …')}</option>
            {GROUPS.filter(([k]) => !members.some((m) => m.principal === k)).map(([k, l]) => <option key={k} value={k}>{tx(l)}</option>)}
            {free.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select value={role} aria-label={tx('Deling')} onChange={(e) => setRole(e.target.value as CloudShareRole)} data-cs-share-role="">
            <option value="viewer">{tx('Kan se')}</option><option value="editor">{tx('Kan redigere')}</option>
          </select>
          <button type="button" className={s.primary} disabled={!who || C.busy} onClick={() => {
            const g = GROUPS.find((x) => x[0] === who)
            setWho('')
            act(() => cloud.svc.setMember(id, g ? { principal: g[0] } : { userId: who }, role))
          }} data-cs-share-add="">{tx('Del')}</button>
        </div>
      )}
      {meta && !owner && members.some((m) => m.user_id === myId) && (
        <div><button type="button" className={s.ghost} disabled={C.busy} onClick={() => {
          if (window.confirm(tx('Fjerne deg selv fra kampanjen? Kopien på denne enheten blir liggende som din egen.'))) {
            void cloud.action(async () => {
              await cloud.svc.leave(id)
            }).then(async (ok) => {
              if (!ok) return
              await cloud.keepLocal()
              onClose()
            })
          }
        }}>{tx('Fjern meg fra kampanjen')}</button></div>
      )}

      {edits && <>
        <h3>{tx('Bilder')}</h3>
        {C.localOnly > 0 && meta?.church_id
          ? <div className={s.rowWrap}>
            <span className={`${s.note} ${s.fill}`} data-cs-local-only={C.localOnly}>{tx('{n} bilder finnes bare på denne enheten. De andre ser ikke disse bildene før de ligger i Fellesmappe.', { n: C.localOnly })}</span>
            <button type="button" className={s.ghost} disabled={C.busy} onClick={() => { if (window.confirm(tx('Legge {n} bilder i Fellesmappe? Alle i menigheten kan se bilder som ligger der.', { n: C.localOnly }))) void cloud.publishImages() }} data-cs-publish="">{tx('Legg bildene i Fellesmappe')}</button>
          </div>
          : C.localOnly === 0 && !C.missing.length && <p className={s.note}>{tx('Alle bildene kan hentes av dem du deler med.')}</p>}
      </>}

      <h3>{tx('Versjoner i skyen')}</h3>
      <p className={s.note}>{tx('Felles for alle som har kampanjen. En automatisk versjon tas høyst hvert tiende minutt når noen endrer.')}</p>
      {edits && (
        <div className={s.rowEnd}>
          <input className={s.grow} value={name} placeholder={tx('Navn på versjonen (valgfritt)')} onChange={(e) => setName(e.target.value)} data-cs-cver-name="" />
          <button type="button" className={s.ghost} disabled={C.busy} onClick={() => {
            const n = name
            setName('')
            void cloud.saveVersion(n).then((ok) => { if (ok) reload() })
          }} data-cs-cver-save="">{tx('Lagre versjon')}</button>
        </div>
      )}
      <ul className={s.verList} data-cs-cversions="">
        {versions.map((v) => (
          <li key={v.id}>
            <span><b>{v.name ?? tx(v.kind === 'auto' ? 'Automatisk' : 'Manuell')}</b> · {when(v.created_at)}{v.created_by_name ? ` · ${v.created_by_name}` : ''}{v.keep && <em> · {tx('beskyttet')}</em>}</span>
            <span className={s.rowWrap}>
              {edits && <button type="button" className={s.ghost} disabled={C.busy} onClick={() => {
                if (window.confirm(tx('Gjenopprette denne versjonen for alle? Det som ligger der nå, tas vare på som en egen versjon.'))) void cloud.restore(v.id).then((ok) => { if (ok) reload() })
              }} data-cs-cver-restore={v.name ?? v.id}>{tx('Gjenopprett')}</button>}
              {(owner || (edits && v.mine && v.kind === 'manual')) && <button type="button" className={s.ghost} disabled={C.busy} onClick={() => {
                if (window.confirm(tx('Slette versjonen «{name}»? Dette kan ikke angres.', { name: v.name ?? when(v.created_at) }))) act(() => cloud.svc.deleteVersion(v.id))
              }}>{tx('Slett')}</button>}
            </span>
          </li>
        ))}
        {!versions.length && <li className={s.note}>{tx('Ingen versjoner i skyen ennå.')}</li>}
      </ul>

      <div className={s.modalFoot}>
        {owner && <button type="button" className={s.danger} disabled={C.busy} onClick={() => {
          if (window.confirm(tx('Flytte kampanjen til papirkurven i skyen? Den blir borte for alle den er delt med, og kan hentes tilbake i 30 dager.'))) {
            void cloud.action(() => cloud.svc.remove(id)).then((ok) => {
              if (!ok) return
              onClose()
              void cloud.run()
            })
          }
        }} data-cs-cloud-trash="">{tx('Flytt til papirkurven')}</button>}
        <button type="button" className={s.primary} onClick={onClose}>{tx('Lukk')}</button>
      </div>
    </Modal>
  )
}

/** Kampanjene i skyen: mine, delt med meg og papirkurven. */
export function CloudListDialog({ c, cloud, tx }: { c: CampaignController; cloud: CampaignCloud; tx: Tx }) {
  const C = useStore(cloud.state)
  const church = useChurch()
  const churchId = church?.id ?? null
  const [tab, setTab] = useState<'mine' | 'shared' | 'trash'>('mine')
  useEffect(() => {
    void cloud.refresh(churchId)
  }, [cloud, churchId])
  const rows = (tab === 'trash' ? C.trash : C.list?.filter((p) => p.mine === (tab === 'mine'))) ?? null
  const act = (fn: () => Promise<unknown>) => void cloud.action(async () => void (await fn())).then((ok) => { if (ok) void cloud.refresh(churchId) })
  return (
    <Modal label={tx('Kampanjer i skyen')} onClose={() => c.set({ dialog: null })} wide>
      <div className={s.tabs} role="tablist">
        {([['mine', 'Mine'], ['shared', 'Delt med meg'], ['trash', 'Papirkurv']] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={s.tab} onClick={() => setTab(k)} data-cs-cloud-tab={k}>{tx(l)}</button>
        ))}
      </div>
      {C.listError && <p role="alert" data-cs-cloud-msg="">{tx(C.listError as Phrase)}</p>}
      {!rows && !C.listError && <p className={s.note}>{tx('Laster …')}</p>}
      <ul className={s.verList} data-cs-cloud-list={tab}>
        {rows?.map((p) => (
          <li key={p.id} data-cs-cloud-item={p.name}>
            <span><b>{p.name}</b><br /><span className={s.note}>
              {tab === 'trash' && p.purge_at ? tx('Slettes {date}', { date: new Date(p.purge_at).toLocaleDateString('nb-NO') }) : tx('Endret {date} av {name}', { date: when(p.updated_at), name: p.updated_by_name ?? p.owner_name })}
              {tab === 'shared' && ` · ${tx('Eier: {name}', { name: p.owner_name })} · ${tx(p.role === 'editor' ? 'Kan redigere' : 'Kan se')}`}
              {tab === 'mine' && p.shared && ` · ${tx('Delt med hele menigheten')}`}
              {tab === 'mine' && p.member_count > 0 && ` · ${tx('Delt med {n}', { n: p.member_count })}`}
            </span></span>
            <span className={s.rowWrap}>
              {tab !== 'trash' && <button type="button" className={s.primary} disabled={C.busy} onClick={() => void cloud.open(p.id)} data-cs-cloud-open={p.name}>{tx('Åpne')}</button>}
              {tab === 'trash' && p.mine && <>
                <button type="button" className={s.ghost} disabled={C.busy} onClick={() => act(() => cloud.svc.undelete(p.id))} data-cs-cloud-undelete={p.name}>{tx('Hent tilbake')}</button>
                <button type="button" className={s.danger} disabled={C.busy} onClick={() => { if (window.confirm(tx('Slette «{name}» for godt fra skyen? Dette kan ikke angres.', { name: p.name }))) act(() => cloud.svc.purge(p.id)) }} data-cs-cloud-purge={p.name}>{tx('Slett for godt')}</button>
              </>}
            </span>
          </li>
        ))}
        {rows && !rows.length && <li className={s.note}>{tx(tab === 'trash' ? 'Papirkurven er tom.' : 'Ingen kampanjer her ennå. Åpne en kampanje og velg «Lagre i skyen».')}</li>}
      </ul>
      {C.usage && <p className={s.note} data-cs-cloud-usage="">
        {tx('Du bruker {a} av {b} MB i skyen.', { a: mb(C.usage.user_bytes), b: mb(C.usage.user_limit) })}
        {C.usage.church_bytes != null && C.usage.church_limit != null && ` ${tx('Menighetens delte kampanjer bruker {a} av {b} MB.', { a: mb(C.usage.church_bytes), b: mb(C.usage.church_limit) })}`}
      </p>}
    </Modal>
  )
}
