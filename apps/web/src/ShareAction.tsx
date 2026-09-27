import { useState } from 'react'
import { copyPublicContent, shareDestinationUrl, sharePublicContent, type PublicShare } from './share'

export function ShareAction({ share }: { share: PublicShare }) {
  const [status, setStatus] = useState('')
  const run = async () => {
    try { setStatus(await sharePublicContent(share) === 'copied' ? 'Link copied.' : 'Share dialog opened.') }
    catch { setStatus('Sharing is unavailable in this browser.') }
  }
  const copy = async () => { try { await copyPublicContent(share); setStatus('Link and text copied.') } catch { setStatus('Copy is unavailable in this browser.') } }
  return <div className="share-action">
    <button type="button" className="subtle-button" onClick={() => void run()}>Share</button>
    <a href={shareDestinationUrl('x', share)} target="_blank" rel="noreferrer">X</a>
    <a href={shareDestinationUrl('reddit', share)} target="_blank" rel="noreferrer">Reddit</a>
    <a href={shareDestinationUrl('facebook', share)} target="_blank" rel="noreferrer">Facebook</a>
    <button type="button" className="subtle-button" onClick={() => void copy()}>Discord copy</button>
    {status && <span role="status" aria-live="polite">{status}</span>}
  </div>
}
