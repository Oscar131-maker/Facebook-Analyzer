import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PostDetail } from '../types'
import TranscriptPanel from './TranscriptPanel'

const post = (over: Partial<PostDetail> = {}): PostDetail => ({
  id: 'p1',
  short_code: 'ABC',
  type: 'Video',
  product_type: 'clips',
  profile_username: 'natgeo',
  caption: null,
  hashtags: null,
  mentions: null,
  url: null,
  timestamp: '2026-01-10T10:00:00Z',
  likes_count: 10,
  comments_count: 2,
  shares_count: 0,
  reactions: null,
  video_play_count: 100,
  video_duration: 30,
  is_pinned: 0,
  display_url: null,
  video_url: null,
  alt_text: null,
  music: null,
  location_name: null,
  first_comment: null,
  latest_comments: null,
  media: { video: '/media/p1/video.mp4' },
  slides: [],
  audio_url: '/media/p1/audio.mp3',
  comments: [],
  clips: [],
  notes: [],
  transcript: {
    post_id: 'p1',
    text: 'hola mundo desde el video',
    engine: 'whisper-1',
    language: 'es',
    status: 'done',
    segments: [
      { start: 0, end: 4.5, text: 'hola mundo' },
      { start: 4.5, end: 9, text: 'desde el video' },
    ],
  },
  ...over,
})

describe('TranscriptPanel', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    })
  })

  it('renders nothing when the post has no transcript', () => {
    const { container } = render(<TranscriptPanel post={post({ transcript: null })} />)
    expect(container.firstChild).toBeNull()
  })

  it('renders timestamped segments and engine info', () => {
    render(<TranscriptPanel post={post()} />)
    expect(screen.getByText(/whisper-1 · es/)).toBeTruthy()
    expect(screen.getByText('hola mundo')).toBeTruthy()
    expect(screen.getByText('0:00')).toBeTruthy()
    expect(screen.getByText('0:04')).toBeTruthy()
  })

  it('opens the video player and seeks when a segment is clicked', async () => {
    render(<TranscriptPanel post={post()} />)
    fireEvent.click(screen.getByText('desde el video'))
    // video preferred over audio when both exist
    await waitFor(() => expect(screen.getByRole('button', { name: /ocultar video/i })).toBeTruthy())
    expect(document.querySelector('video')?.getAttribute('src')).toBe('/media/p1/video.mp4')
    expect(screen.getByText('desde el video').closest('button')?.getAttribute('aria-current')).toBe('true')
  })

  it('warns when no media is available to seek', () => {
    render(<TranscriptPanel post={post({ media: {}, audio_url: null })} />)
    fireEvent.click(screen.getByText('hola mundo'))
    expect(screen.getByRole('alert').textContent).toContain('No hay video ni audio')
  })

  it('copies the transcript with and without timestamps', async () => {
    const writeText = vi.mocked(navigator.clipboard.writeText)
    render(<TranscriptPanel post={post()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Copiar texto' }))
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('hola mundo\ndesde el video'))

    fireEvent.click(screen.getByRole('button', { name: 'Copiar con tiempos' }))
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('[0:00] hola mundo\n[0:04] desde el video'))
  })

  it('hides the "copiar con tiempos" path for transcripts without segments', () => {
    render(
      <TranscriptPanel
        post={post({ transcript: { ...post().transcript!, segments: [] } })}
      />,
    )
    expect(screen.getByRole('button', { name: 'Copiar con tiempos' })).toHaveProperty('disabled', true)
    expect(screen.getByText('hola mundo desde el video')).toBeTruthy()
  })
})
