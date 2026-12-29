/** Laster ned en fil i nettleseren (samme fremgangsmåte som verktøyene bruker). */
export function downloadBlob(b: Blob, name: string): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(b)
  a.download = name
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(a.href)
    a.remove()
  }, 60000)
}
