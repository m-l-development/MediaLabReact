/** Filer Photo kan åpne i tillegg til vanlige bilder: HEIC (iPhone), PDF og Photoshop (PSD). */
export type ForeignKind = 'heic' | 'pdf' | 'psd'
export const FOREIGN_ACCEPT = '.heic,.heif,image/heic,image/heif,.pdf,application/pdf,.psd,image/vnd.adobe.photoshop'

const EXT: Record<string, ForeignKind> = { heic: 'heic', heif: 'heic', pdf: 'pdf', psd: 'psd' }

/** Filtypen ut fra navn og type (nettlesere oppgir ofte ingen type for HEIC og PSD). null = ikke en av disse. */
export function foreignKind(f: { name?: string; type?: string }): ForeignKind | null {
  const t = (f.type ?? '').toLowerCase()
  if (/^image\/hei[cf]/.test(t)) return 'heic'
  if (t === 'application/pdf') return 'pdf'
  if (/photoshop|x-psd|\/psd$/.test(t)) return 'psd'
  if (/^(image\/(png|jpeg|webp|gif)|video\/|audio\/)/.test(t)) return null
  return EXT[(f.name ?? '').split('.').pop()?.toLowerCase() ?? ''] ?? null
}

/** Feil brukeren skal få forklart. */
export class OpenFileError extends Error {
  readonly code: 'load' | 'password' | 'unsupported' | 'corrupt' | 'large'
  constructor(code: OpenFileError['code']) {
    super(code)
    this.code = code
  }
}

/** Høyeste filstørrelse (hele filen leses inn i minnet). */
export const FOREIGN_MAX: Record<ForeignKind, number> = { heic: 60e6, pdf: 200e6, psd: 400e6 }
