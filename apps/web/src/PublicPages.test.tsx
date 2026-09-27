import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { Help, Privacy, Rules, Terms } from './PublicPages'

afterEach(() => cleanup())

describe('public policy and help pages', () => {
  it('describes local and opt-in Cloud Bot source handling consistently', () => {
    render(<MemoryRouter><><Rules /><Privacy /><Terms /><Help /></></MemoryRouter>)

    const privacy = screen.getByRole('heading', { name: 'Privacy policy' }).parentElement!
    expect(within(privacy).getByText(/Local Bot source stays in your browser/)).toBeTruthy()
    expect(within(privacy).getByText(/only when you explicitly upload a selected version/)).toBeTruthy()
    expect(within(privacy).getByText(/can be disabled or deleted by you/)).toBeTruthy()
    expect(within(privacy).getByText(/never shown in public profiles/)).toBeTruthy()
    expect(within(privacy).getByText(/final retention period are deployment\/legal TBDs/)).toBeTruthy()

    const rules = screen.getByRole('heading', { name: 'Competition rules' }).parentElement!
    expect(within(rules).getByText(/future Verified Mode would require separate trusted compute/)).toBeTruthy()
    expect(within(rules).getByText(/source stays on your device; Cloud Bot source is stored privately only after your explicit upload consent/)).toBeTruthy()

    const terms = screen.getByRole('heading', { name: 'Terms of use' }).parentElement!
    expect(within(terms).getByText(/Cloud Bot upload occurs only after your explicit consent/)).toBeTruthy()
    expect(within(terms).getByText(/provide no competitive advantage/)).toBeTruthy()
  })

  it('documents direct OBS use without requiring Twitch or Kick connections', () => {
    render(<MemoryRouter><Help /></MemoryRouter>)
    const help = screen.getByRole('heading', { name: 'Help and user guide' }).parentElement!
    expect(within(help).getByRole('heading', { name: 'Streaming with OBS' })).toBeTruthy()
    expect(within(help).getByText(/Twitch and Kick API connections are not required for browser-source streaming/)).toBeTruthy()
    expect(within(help).getByText(/Streamer View is read-only and contains no source/)).toBeTruthy()
  })
})
