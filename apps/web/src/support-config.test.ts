import { describe, expect, it } from 'vitest'
import { parseSupportLinks } from './support-config'

describe('support provider configuration', () => {
  it('exposes only configured HTTPS external provider links', () => {
    expect(parseSupportLinks({ VITE_SUPPORT_KOFI_URL: 'https://ko-fi.com/example', VITE_SUPPORT_URL: 'http://unsafe.test' })).toEqual([{ provider: 'Ko-fi', url: 'https://ko-fi.com/example' }])
  })
  it('hides absent, credential-bearing, or malformed provider URLs', () => {
    expect(parseSupportLinks({ VITE_SUPPORT_URL: 'https://user:pass@example.test/donate', VITE_SUPPORT_PAYPAL_URL: 'broken' })).toEqual([])
  })
})
