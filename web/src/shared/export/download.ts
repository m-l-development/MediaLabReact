import { offerShare } from './share-file'

function save(b: Blob, name: string, keepMs: number): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(b)
  a.download = name
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(a.href)
    a.remove()
  }, keepMs)
}

/** Laster ned en fil i nettleseren. Bilder og videoer på iPhone og iPad kan også lagres i Bilder (share-file.tsx). */
export function downloadBlob(b: Blob, name: string, keepMs = 60000): void {
  if (!offerShare(b, name, () => save(b, name, keepMs))) save(b, name, keepMs)
}
