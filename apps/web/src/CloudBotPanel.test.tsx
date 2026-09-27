import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CloudBotPanel } from './CloudBotPanel'

const mocks = vi.hoisted(() => ({ list: vi.fn(), upload: vi.fn(), enable: vi.fn(), disable: vi.fn(), autoRivalry: vi.fn(), delete: vi.fn() }))
vi.mock('./api', () => ({
  ApiError: class ApiError extends Error { constructor(public status: number, public code: string) { super(code) } },
  cloudBotApi: mocks,
}))

beforeEach(() => { vi.clearAllMocks(); mocks.list.mockResolvedValue({ versions: [] }) })

describe('Cloud Bot consent and owner controls', () => {
  it('does not upload selected source before explicit offline execution consent', async () => {
    mocks.upload.mockResolvedValue({ version: { id: 'version-1', ownerId: 'owner', label: 'bot.js', language: 'javascript', checksum: 'a'.repeat(64), sourceBytes: 20, enabled: false, autoRivalry: false, createdAt: '', updatedAt: '' } })
    render(<CloudBotPanel />)
    const file = new File(['export default 1'], 'bot.js', { type: 'text/javascript' })
    Object.defineProperty(file, 'text', { value: async () => 'export default 1' })
    fireEvent.change(screen.getByLabelText('Source file'), { target: { files: [file] } })
    const upload = screen.getByRole('button', { name: 'Upload Cloud Bot version' })
    expect((upload as HTMLButtonElement).disabled).toBe(true)
    expect(mocks.upload).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox', { name: /source leaves my device/i }))
    fireEvent.click(upload)
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledWith({ consent: true, label: 'bot.js', language: 'javascript', source: 'export default 1' }))
    expect((await screen.findByText(/Encrypted Cloud Bot version uploaded/)).textContent).toContain('Encrypted Cloud Bot version uploaded')
  })

  it('reports unconfigured storage without claiming source was uploaded', async () => {
    mocks.list.mockRejectedValue(new Error('down'))
    render(<CloudBotPanel />)
    expect((await screen.findByRole('alert')).textContent).toContain('could not complete')
    expect(screen.getAllByText('Cloud Bot status is unavailable. Local Bot remains available on this device.').length).toBeGreaterThan(0)
  })
})
