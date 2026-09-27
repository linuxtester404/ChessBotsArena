import { render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PublicMetadata } from './PublicMetadata'

afterEach(() => { document.head.querySelectorAll('link[rel="canonical"], meta[name="description"], meta[property^="og:"], meta[name^="twitter:"]').forEach((element) => element.remove()); document.title = 'test' })

describe('public route metadata', () => {
  it('sets title, social descriptions, and same-origin canonical URL', async () => {
    window.history.replaceState({}, '', '/bots/profile')
    render(<PublicMetadata title="Public bot · ChessBots Arena" description="Public profile details." path="/bots/bot-id" />)
    await waitFor(() => expect(document.title).toBe('Public bot · ChessBots Arena'))
    expect(document.head.querySelector('meta[property="og:description"]')?.getAttribute('content')).toBe('Public profile details.')
    expect(document.head.querySelector('meta[name="twitter:description"]')?.getAttribute('content')).toBe('Public profile details.')
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(`${window.location.origin}/bots/bot-id`)
  })
})
