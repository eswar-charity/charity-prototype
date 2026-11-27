// Photo and video attachments for the Room and chat. Photos go to Supabase Storage (through our server, which checks them);
// videos go straight from the browser to Mux and play in the Mux Player.
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ImagePlus, X } from 'lucide-react'
import { putVideo, remote } from './client.js'

const MuxPlayer = lazy(() => import('@mux/mux-player-react')) // large, so only loaded when a video is first shown
const MAX_VIDEO = 500 * 1024 * 1024
const MAX_IMAGE = 4 * 1024 * 1024

/** Phone photos are often over the 4 MB limit; scale big ones down in the browser first. GIFs are left alone. */
async function shrink(file) {
  if (file.size <= 1.5 * 1024 * 1024 || file.type === 'image/gif' || typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85))
    return blob && blob.size < file.size ? blob : file
  } catch { return file }
}

/** Holds one chosen file and knows how to upload it. `upload(eventKey)` → { imagePath } | { videoUploadId } | {}. */
export function useAttachment() {
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState('')
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== 'function') { setPreview(''); return undefined }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const kind = !file ? null : file.type.startsWith('video/') ? 'video' : 'image'
  const pick = (f) => {
    setError('')
    if (!f) return
    if (!f.type.startsWith('image/') && !f.type.startsWith('video/')) return setError('Attach a photo or a video.')
    if (f.type.startsWith('video/') && f.size > MAX_VIDEO) return setError('Videos can be up to 500 MB.')
    setFile(f)
  }
  const clear = () => { setFile(null); setProgress(null); setError('') }

  const upload = async (eventKey) => {
    if (!file) return {}
    if (kind === 'video') {
      setProgress(0)
      const up = await remote.createVideoUpload(file.name)
      await putVideo(up.url, file, setProgress)
      return { videoUploadId: up.id }
    }
    setProgress(0.3)
    const blob = await shrink(file)
    if (blob.size > MAX_IMAGE) throw new Error('That photo is over 4 MB. Choose a smaller one.')
    return { imagePath: (await remote.uploadImage(eventKey, blob)).path }
  }
  return { file, kind, preview, progress, error, pick, clear, upload, done: () => { setFile(null); setProgress(null) } }
}

export function AttachButton({ att, disabled, compact }) {
  const input = useRef(null)
  return (
    <>
      <button type="button" className={compact ? 'icon-btn' : 'ch-btn ch-btn--text ch-btn--sm composer__file'} disabled={disabled} onClick={() => input.current?.click()} aria-label={compact ? 'Add a photo or video' : undefined}>
        <ImagePlus size={compact ? 18 : 16} aria-hidden="true" />{!compact && ' Add a photo or video'}
      </button>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp,video/*" className="ch-sr" tabIndex={-1} aria-hidden="true"
        onChange={(e) => { att.pick(e.target.files?.[0]); e.target.value = '' }} />
    </>
  )
}

export function AttachmentPreview({ att, busy }) {
  if (!att.file) return att.error ? <p className="ch-field__hint" role="alert">{att.error}</p> : null
  return (
    <div className="composer__media attach">
      {att.kind === 'video' ? <video src={att.preview} muted aria-label="Video you are about to post" /> : <img src={att.preview} alt="Photo you are about to post" />}
      <div className="attach__meta">
        <strong>{att.file.name}</strong>
        <span>{(att.file.size / 1048576).toFixed(1)} MB{att.kind === 'video' ? ' · stored with Mux' : ''}</span>
        {att.progress !== null && <progress value={att.progress} max="1" aria-label="Upload progress" />}
      </div>
      <button type="button" className="icon-btn" onClick={att.clear} disabled={busy} aria-label="Remove attachment"><X size={18} aria-hidden="true" /></button>
      {att.error && <p className="ch-field__hint" role="alert">{att.error}</p>}
    </div>
  )
}

/** Shows an item's photo (a URL) and/or video (Mux). */
export function MediaView({ item, name }) {
  const v = item.video
  return (
    <>
      {item.mediaUrl && <img className="room__photo" src={item.mediaUrl} alt={`Photo shared by ${name}`} loading="lazy" />}
      {v?.status === 'ready' && v.playbackId && (
        <div className="room__video">
          <Suspense fallback={<div className="room__video-wait">Loading player…</div>}>
            <MuxPlayer playbackId={v.playbackId} streamType="on-demand" accentColor="#007db5" metadata={{ video_title: `Video from ${name}` }} style={{ aspectRatio: '16 / 9', width: '100%' }} />
          </Suspense>
        </div>
      )}
      {v?.status === 'processing' && <p className="room__video-wait" role="status">Your video is being prepared. It will appear here in a moment.</p>}
      {v?.status === 'errored' && <p className="room__video-wait room__video-wait--bad" role="status">This video could not be processed.</p>}
    </>
  )
}
