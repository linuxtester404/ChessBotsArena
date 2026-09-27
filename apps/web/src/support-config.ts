export type SupportProvider = 'PayPal' | 'Ko-fi' | 'Buy Me a Coffee' | 'Support'
export type SupportLink = { provider: SupportProvider; url: string }

export function parseSupportLinks(config: Record<string, string | undefined>): SupportLink[] {
  const candidates: [SupportProvider, string | undefined][] = [
    ['PayPal', config.VITE_SUPPORT_PAYPAL_URL],
    ['Ko-fi', config.VITE_SUPPORT_KOFI_URL],
    ['Buy Me a Coffee', config.VITE_SUPPORT_BUYMEACOFFEE_URL],
    ['Support', config.VITE_SUPPORT_URL],
  ]
  return candidates.flatMap(([provider, value]) => {
    if (!value) return []
    try {
      const url = new URL(value)
      if (url.protocol !== 'https:' || url.username || url.password) return []
      return [{ provider, url: url.toString() }]
    } catch { return [] }
  })
}

export const configuredSupportLinks = () => parseSupportLinks({
  VITE_SUPPORT_PAYPAL_URL: import.meta.env.VITE_SUPPORT_PAYPAL_URL,
  VITE_SUPPORT_KOFI_URL: import.meta.env.VITE_SUPPORT_KOFI_URL,
  VITE_SUPPORT_BUYMEACOFFEE_URL: import.meta.env.VITE_SUPPORT_BUYMEACOFFEE_URL,
  VITE_SUPPORT_URL: import.meta.env.VITE_SUPPORT_URL,
})
