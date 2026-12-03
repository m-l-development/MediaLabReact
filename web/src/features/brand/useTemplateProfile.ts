import { useSyncExternalStore } from 'react'
import type { BrandProfile } from '../../domain/brand'
import { useBrandProfile } from './useBrandProfile'

/**
 * Malprofilen: om menighetens designprofil skal brukes på malene (fargevalget «Menighetens profil», designforslag og
 * font på nye tekster). To innstillinger, med ulikt omfang:
 *
 * - Sentral (BrandProfile.templates, for hele menigheten): AV som standard. Bare Admin og Designer kan endre den, i
 *   Admin → Merkevareprofil (lagres i menighetens profil; databasen avgjør hvem som kan lagre).
 * - Personlig (bare denne brukeren i denne nettleseren, localStorage): «følg menigheten» (standard), «av» eller «på».
 *   Alle kan slå profilen AV for seg selv. Å slå den PÅ for seg selv mens den sentralt er av, kan bare Admin og Designer
 *   (designarbeid uten at den blir obligatorisk for alle).
 *
 * Ingen menighet/profil = alltid av: malene brukes med sitt originale design.
 */
export type Personal = 'on' | 'off' | null

export function templateProfileOn(o: { profile: BrandProfile | null; canEdit: boolean; personal: Personal }): boolean {
  if (!o.profile) return false
  const central = o.profile.templates === true
  if (o.personal === 'off') return false
  if (o.personal === 'on') return central || o.canEdit
  return central
}

const key = (church: string) => `medialab.malprofil.${church}`
const subs = new Set<() => void>()

function read(church: string | null): Personal {
  if (!church) return null
  try {
    const v = localStorage.getItem(key(church))
    return v === 'on' || v === 'off' ? v : null
  } catch {
    return null
  }
}

export function setPersonalTemplateProfile(church: string, v: Personal): void {
  try {
    if (v) localStorage.setItem(key(church), v)
    else localStorage.removeItem(key(church))
  } catch {
    // privat modus o.l.: innstillingen gjelder bare til siden lastes på nytt
  }
  for (const f of subs) f()
}

const subscribe = (f: () => void) => {
  subs.add(f)
  return () => { subs.delete(f) }
}

export interface TemplateProfileState {
  /** Profilen når malprofilen gjelder for denne brukeren nå, ellers null (malenes originale design). */
  profile: BrandProfile | null
  /** Menighetens profil (uansett innstilling), eller null. */
  brand: BrandProfile | null
  churchId: string | null
  /** Den sentrale innstillingen (hele menigheten). */
  central: boolean
  personal: Personal
  /** Admin eller Designer: kan endre den sentrale innstillingen og slå profilen på for seg selv. */
  canEdit: boolean
}

export function useTemplateProfile(): TemplateProfileState {
  const b = useBrandProfile()
  const personal = useSyncExternalStore(subscribe, () => read(b.churchId), () => null)
  const on = templateProfileOn({ profile: b.profile, canEdit: b.canEdit, personal })
  return { profile: on ? b.profile : null, brand: b.profile, churchId: b.churchId, central: !!b.profile?.templates, personal, canEdit: b.canEdit }
}
