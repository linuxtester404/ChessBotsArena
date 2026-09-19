import { digestLoginRateLimitFingerprint, digestRateLimitIp, getPepper } from './credentials'
import type { RegistrationStore } from './store'

export const LOGIN_RATE_WINDOW_MS = 15 * 60 * 1000
const LOGIN_IP_LIMIT = 10
const LOGIN_CREDENTIAL_LIMIT = 5

export function createLoginRateLimiter(store: RegistrationStore, options: { now?: () => Date; pepper?: Buffer } = {}) {
  const currentTime = options.now ?? (() => new Date())
  const pepper = () => options.pepper ?? getPepper()
  return {
    async allow(ip: string, loginId: string): Promise<boolean> {
      const now = currentTime()
      const ipAllowed = await store.consumeRateLimit('login_ip', digestRateLimitIp(ip, pepper()), LOGIN_IP_LIMIT, LOGIN_RATE_WINDOW_MS, now)
      const credentialAllowed = await store.consumeRateLimit('login_credential', digestLoginRateLimitFingerprint(loginId, pepper()), LOGIN_CREDENTIAL_LIMIT, LOGIN_RATE_WINDOW_MS, now)
      return ipAllowed && credentialAllowed
    },
  }
}
