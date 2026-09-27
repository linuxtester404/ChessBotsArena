export type PublicShare = { path: string; title: string; text: string }

export function publicShareUrl(path: string, origin = window.location.origin) {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) throw new Error('A public share path must be root-relative.')
  const base = new URL(origin)
  const result = new URL(path, base)
  if (result.origin !== base.origin) throw new Error('A public share path must stay on this site.')
  return result.toString()
}

export function shareText(share: PublicShare, origin?: string) {
  return `${share.text}\n${publicShareUrl(share.path, origin)}`
}

export function shareDestinationUrl(destination: 'x' | 'reddit' | 'facebook', share: PublicShare, origin?: string) {
  const url = publicShareUrl(share.path, origin)
  const text = shareText(share, origin)
  if (destination === 'x') return `https://x.com/intent/post?text=${encodeURIComponent(text)}`
  if (destination === 'reddit') return `https://www.reddit.com/submit?url=${encodeURIComponent(url)}&title=${encodeURIComponent(share.title)}`
  return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`
}

export async function copyPublicContent(share: PublicShare, dependencies: { copy?: (value: string) => Promise<void>; origin?: string } = {}) {
  const copy = dependencies.copy ?? navigator.clipboard?.writeText?.bind(navigator.clipboard)
  if (!copy) throw new Error('Copying is unavailable in this browser.')
  await copy(shareText(share, dependencies.origin))
}

export async function sharePublicContent(share: PublicShare, dependencies: { nativeShare?: (data: ShareData) => Promise<void>; copy?: (value: string) => Promise<void>; origin?: string } = {}) {
  const url = publicShareUrl(share.path, dependencies.origin)
  const data = { title: share.title, text: share.text, url }
  const nativeShare = dependencies.nativeShare ?? navigator.share?.bind(navigator)
  if (nativeShare) { await nativeShare(data); return 'native' as const }
  await copyPublicContent(share, dependencies)
  return 'copied' as const
}
