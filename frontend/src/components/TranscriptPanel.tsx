import { useEffect, useRef, useState } from 'react'
import type { PostDetail } from '../types'

function fmtTime(s: number): string {
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m}:${sec.toString().padStart(2, '0')}`
}

/** Timestamped transcript with resilient media seeking and clipboard feedback. */
export default function TranscriptPanel({ post }: { post: PostDetail }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  // Only one player visible at a time — avoids confusing double playback.
  const [player, setPlayer] = useState<'video' | 'audio' | 'none'>('none')
  const [activeSeg, setActiveSeg] = useState<number | null>(null)
  const [copied, setCopied] = useState('')
  const [mediaError, setMediaError] = useState('')
  const pendingSeek = useRef<number | null>(null)
  const showVideo = player === 'video'
  const showAudio = player === 'audio'

  const safePlay = (el: HTMLMediaElement) => {
    try {
      const result = el.play?.()
      result?.catch?.(() => {
        setMediaError('El navegador bloqueó la reproducción automática. Pulsa play en el reproductor.')
      })
    } catch {
      // jsdom and some browsers expose play() but do not implement it.
    }
  }

  useEffect(() => {
    if (pendingSeek.current == null || player === 'none') return
    const el = player === 'video' ? videoRef.current : audioRef.current
    if (!el) return
    el.currentTime = pendingSeek.current
    safePlay(el)
    pendingSeek.current = null
  }, [player])

  const tr = post.transcript
  if (!tr) return null
  const segs = tr.segments ?? []

  const copy = async (withTimes: boolean) => {
    const text = segs.length
      ? segs.map((s) => (withTimes ? `[${fmtTime(s.start)}] ${s.text}` : s.text)).join('\n')
      : tr.text
    try {
      await navigator.clipboard.writeText(text)
      setCopied(withTimes ? 'Copiado con tiempos' : 'Copiado')
      setMediaError('')
      window.setTimeout(() => setCopied(''), 2000)
    } catch {
      setMediaError('No se pudo acceder al portapapeles. Selecciona y copia el texto manualmente.')
    }
  }

  const seekTo = (t: number, idx: number) => {
    setActiveSeg(idx)
    setMediaError('')
    pendingSeek.current = t

    if (player === 'none') {
      if (post.media.video) setPlayer('video')
      else if (post.audio_url) setPlayer('audio')
      else setMediaError('No hay video ni audio descargado para saltar a este tiempo.')
      return
    }

    const el = player === 'video' ? videoRef.current : audioRef.current
    if (!el) return
    el.currentTime = t
    safePlay(el)
    pendingSeek.current = null
  }

  const syncActiveSegment = (time: number) => {
    const idx = segs.findIndex((s) => time >= s.start && time < s.end)
    if (idx >= 0) setActiveSeg(idx)
  }

  // Switching players pauses the outgoing one.
  const togglePlayer = (next: 'video' | 'audio') => {
    const other = next === 'video' ? audioRef.current : videoRef.current
    if (other) other.pause()
    pendingSeek.current = null
    setMediaError('')
    setPlayer((p) => (p === next ? 'none' : next))
  }

  return (
    <div className="grid lg:grid-cols-[1fr_minmax(280px,360px)] gap-4 items-start">
      {/* LEFT — transcript scrolls with the modal body */}
      <div className="min-w-0 rounded-md bg-panel border border-border p-4">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <p className="text-[11px] font-medium text-gray-500">
            {tr.engine} · {tr.language}
          </p>
          <span className="flex-1" />
          <button
            onClick={() => copy(false)}
            className="px-3 py-1.5 rounded-md text-xs border border-border text-gray-300 hover:border-accent"
          >
            Copiar texto
          </button>
          <button
            onClick={() => copy(true)}
            disabled={segs.length === 0}
            className="px-3 py-1.5 rounded-md text-xs border border-border text-gray-300 hover:border-accent disabled:opacity-40"
          >
            Copiar con tiempos
          </button>
          {copied && <span className="text-[11px] text-emerald-400">{copied}</span>}
          {mediaError && (
            <span role="alert" className="basis-full text-[11px] leading-relaxed text-red-300">
              {mediaError}
            </span>
          )}
        </div>
        {segs.length > 0 ? (
          <div className="space-y-0.5">
            {segs.map((s, i) => (
              <button
                key={i}
                onClick={() => seekTo(s.start, i)}
                aria-current={activeSeg === i ? 'true' : undefined}
                className={`w-full text-left flex gap-3 px-2 py-1.5 rounded text-sm transition group ${
                  activeSeg === i ? 'bg-accent/15 ring-1 ring-accent/20' : 'hover:bg-white/5'
                }`}
              >
                <span className="shrink-0 font-mono text-[11px] leading-6 text-sky-400 group-hover:text-sky-300">
                  {fmtTime(s.start)}
                </span>
                <span className="text-gray-200 leading-6">{s.text}</span>
              </button>
            ))}
          </div>
        ) : (
          <>
            <p className="whitespace-pre-wrap text-sm text-gray-200">{tr.text}</p>
            <p className="mt-3 text-[11px] text-gray-500">
              Esta transcripción no tiene timestamps (re-transcribe con whisper-1 para obtenerlos).
            </p>
          </>
        )}
      </div>

      {/* RIGHT — fixed column: toggles + players stay visible while scrolling */}
      <div className="lg:sticky lg:top-14 space-y-3">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => togglePlayer('video')}
            aria-pressed={showVideo}
            className={`px-3 py-1.5 rounded-md text-xs border transition ${
              showVideo ? 'border-accent text-white bg-accent/20' : 'border-border text-gray-400 hover:text-gray-200'
            }`}
          >
            {showVideo ? 'Ocultar video' : 'Mostrar video'}
          </button>
          <button
            onClick={() => togglePlayer('audio')}
            aria-pressed={showAudio}
            className={`px-3 py-1.5 rounded-md text-xs border transition ${
              showAudio ? 'border-accent text-white bg-accent/20' : 'border-border text-gray-400 hover:text-gray-200'
            }`}
          >
            {showAudio ? 'Ocultar audio' : 'Mostrar audio'}
          </button>
        </div>

        {(showVideo || showAudio) && (
          <div className="space-y-2 rounded-md bg-panel border border-border p-3">
            {showVideo &&
              (post.media.video ? (
                <video
                  ref={videoRef}
                  src={post.media.video}
                  controls
                  preload="metadata"
                  className="w-full rounded-md object-contain"
                  onTimeUpdate={(e) => syncActiveSegment(e.currentTarget.currentTime)}
                />
              ) : (
                <p className="text-xs text-gray-500">Video no descargado — usa "Descargar media".</p>
              ))}
            {showAudio &&
              (post.audio_url ? (
                <audio
                  ref={audioRef}
                  src={post.audio_url}
                  controls
                  preload="metadata"
                  className="w-full h-8"
                  onTimeUpdate={(e) => syncActiveSegment(e.currentTarget.currentTime)}
                />
              ) : (
                <p className="text-xs text-gray-500">Audio no disponible — extráelo en la pestaña "Audio".</p>
              ))}
          </div>
        )}

        {segs.length > 0 && (
          <p className="text-[11px] text-gray-500">
            Click en una línea para abrir el mejor reproductor disponible y saltar al segundo exacto.
          </p>
        )}
      </div>
    </div>
  )
}
