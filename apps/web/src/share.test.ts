import { describe, expect, it, vi } from 'vitest'
import { publicShareUrl, shareDestinationUrl, sharePublicContent, shareText } from './share'

const share = { path: '/matches/public-match', title: 'Public match', text: 'Alpha defeated Beta\nRapid • ChessBots Arena' }
describe('public sharing', () => {
  it('uses factual public paths and supports native sharing', async () => {
    const nativeShare = vi.fn().mockResolvedValue(undefined)
    await expect(sharePublicContent(share, { nativeShare, origin: 'https://arena.test' })).resolves.toBe('native')
    expect(nativeShare).toHaveBeenCalledWith({ title: share.title, text: share.text, url: 'https://arena.test/matches/public-match' })
  })
  it('copies the public URL when native sharing is unavailable', async () => {
    const copy = vi.fn().mockResolvedValue(undefined)
    await expect(sharePublicContent(share, { copy, origin: 'https://arena.test' })).resolves.toBe('copied')
    expect(copy).toHaveBeenCalledWith(shareText(share, 'https://arena.test'))
  })
  it('rejects non-public paths and generates bounded social URLs', () => {
    expect(() => publicShareUrl('https://private.test')).toThrow('root-relative')
    expect(() => publicShareUrl('//private.test')).toThrow('root-relative')
    expect(() => publicShareUrl('/\\private.test')).toThrow('root-relative')
    expect(shareDestinationUrl('x', share, 'https://arena.test')).toContain('x.com/intent/post')
    expect(shareText(share, 'https://arena.test')).not.toContain('Login ID')
  })
})
