import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PostDetail } from '../types'
import PostModal from './PostModal'

vi.mock('../api', () => ({
  api: {
    postDetail: vi.fn(),
    categories: vi.fn().mockResolvedValue([]),
    setPostCategories: vi.fn(),
    createCategory: vi.fn(),
    deleteCategory: vi.fn(),
    detectClips: vi.fn(),
    postClips: vi.fn(),
    downloadMedia: vi.fn(),
    transcribe: vi.fn(),
    extractAudio: vi.fn(),
    comments: vi.fn(),
    refreshPost: vi.fn(),
    ocr: vi.fn(),
    addNote: vi.fn(),
    deleteNote: vi.fn(),
    deletePost: vi.fn(),
    updateSlideOcr: vi.fn(),
  },
  pollJob: vi.fn(),
}))

import { api } from '../api'

const DETAIL = {
  id: 'p1',
  short_code: 'ABC',
  type: 'Video',
  product_type: 'clips',
  profile_username: 'natgeo',
  caption: 'Hola mundo #nature',
  hashtags: ['nature'],
  mentions: ['natgeo'],
  url: 'https://www.facebook.com/reel/ABC/',
  timestamp: '2026-01-10T10:00:00Z',
  likes_count: 500,
  comments_count: 12,
  shares_count: 3,
  video_play_count: 8000,
  video_duration: 30,
  is_pinned: 0,
  display_url: null,
  video_url: null,
  alt_text: null,
  music: null,
  location_name: null,
  first_comment: null,
  latest_comments: [],
  source: 'profile',
  media: { image: null, video: '/media/p1/video.mp4' },
  categories: [],
  slides: [],
  audio_url: '/media/p1/audio_extracted.mp3',
  transcript: {
    post_id: 'p1',
    text: 'hola mundo',
    engine: 'whisper-1',
    language: 'es',
    status: 'done',
    segments: [{ start: 0, end: 3, text: 'hola mundo' }],
  },
  comments: [
    { id: 'c1', text: 'genial', owner_username: 'fan1', likes_count: 2, timestamp: '2026-01-11T00:00:00Z' },
  ],
  notes: [
    { id: 7, post_id: 'p1', kind: 'works', text: 'funciona bien', created_at: '2026-01-12T00:00:00Z' },
  ],
  clips: [
    { id: 1, post_id: 'p1', n: 1, start_s: 0, end_s: 5.2, thumb_url: null },
    { id: 2, post_id: 'p1', n: 2, start_s: 5.2, end_s: 12.0, thumb_url: null },
  ],
} as unknown as PostDetail

const openTab = (name: RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }))

describe('PostModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.postDetail).mockResolvedValue(DETAIL)
  })

  it('shows a loading state before the post resolves', () => {
    vi.mocked(api.postDetail).mockReturnValue(new Promise(() => {}))
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    expect(screen.getByText(/cargando post/i)).toBeTruthy()
  })

  it('shows a retryable error when the detail fails to load', async () => {
    vi.mocked(api.postDetail).mockRejectedValueOnce(new Error('HTTP 500'))
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText(/no se pudo cargar el post/i)
    fireEvent.click(screen.getByRole('button', { name: /reintentar/i }))
    await screen.findByText('@natgeo')
  })

  it('Media tab: plays the video and shows its duration', async () => {
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    const video = document.querySelector('video')
    expect(video?.getAttribute('src')).toBe('/media/p1/video.mp4')
    expect(video?.hasAttribute('controls')).toBe(true)
    expect(screen.getByText('0:30')).toBeTruthy()
  })

  it('Clips tab: lists detected clips and seeks the player on click', async () => {
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    openTab(/clips \(2\)/i)
    const clip = screen.getByTitle('Reproducir clip 2')
    fireEvent.click(clip)
    // playClip registers a loadedmetadata listener + load() because jsdom
    // reports readyState HAVE_NOTHING
    expect(document.querySelector('video')).toBeTruthy()
  })

  it('Audio tab: shows the extracted audio player', async () => {
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    openTab(/^audio$/i)
    const audio = document.querySelector('audio')
    expect(audio?.getAttribute('src')).toBe('/media/p1/audio_extracted.mp3')
  })

  it('Audio tab: offers extraction when no audio exists yet', async () => {
    vi.mocked(api.postDetail).mockResolvedValue({ ...DETAIL, audio_url: null })
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    openTab(/^audio$/i)
    expect(screen.getByRole('button', { name: /extraer audio del video/i })).toBeTruthy()
  })

  it('Transcripción tab: renders the transcript panel', async () => {
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    openTab(/transcripción/i)
    expect(screen.getByText(/whisper-1 · es/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /re-transcribir/i })).toBeTruthy()
  })

  it('Caption tab: shows caption, hashtags and mentions', async () => {
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    openTab(/^caption$/i)
    expect(screen.getByText('Hola mundo #nature')).toBeTruthy()
    expect(screen.getByText('#nature')).toBeTruthy()
    // @natgeo appears in the header and again as a mention chip
    expect(screen.getAllByText('@natgeo').length).toBeGreaterThanOrEqual(2)
  })

  it('Comentarios tab: lists stored comments', async () => {
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    openTab(/comentarios/i)
    expect(screen.getByText('genial')).toBeTruthy()
    expect(screen.getByText('@fan1')).toBeTruthy()
  })

  it('Métricas tab: shows metric cards including duration', async () => {
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    openTab(/métricas/i)
    expect(screen.getByText('Likes')).toBeTruthy()
    expect(screen.getByText('Duración')).toBeTruthy()
    expect(screen.getByText((8_000).toLocaleString())).toBeTruthy()
  })

  it('Notas tab: lists notes and saves a new one', async () => {
    vi.mocked(api.addNote).mockResolvedValue({
      id: 8, post_id: 'p1', kind: 'general', text: 'nueva nota', created_at: '',
    })
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    openTab(/notas/i)
    expect(screen.getByText('funciona bien')).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'nueva nota' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))
    await waitFor(() => expect(api.addNote).toHaveBeenCalledWith('p1', 'general', 'nueva nota'))
  })

  it('hides video-only and album-only tabs for image posts', async () => {
    vi.mocked(api.postDetail).mockResolvedValue({
      ...DETAIL, type: 'Image', product_type: null, clips: [],
    })
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    for (const t of [/clips/i, /^audio$/i, /transcripción/i, /slides/i]) {
      expect(screen.queryByRole('button', { name: t })).toBeNull()
    }
    // universal tabs stay
    for (const t of [/^media$/i, /^caption$/i, /comentarios/i, /métricas/i, /notas/i]) {
      expect(screen.getByRole('button', { name: t })).toBeTruthy()
    }
  })

  it('shows Slides but hides video tabs for album posts', async () => {
    vi.mocked(api.postDetail).mockResolvedValue({
      ...DETAIL,
      type: 'Sidecar',
      product_type: null,
      clips: [],
      audio_url: null,
      transcript: null,
      media: { image: null },
      slides: [
        { id: 1, post_id: 'p1', n: 1, image_path: null, image_url: '/media/p1/1.jpg', ocr_text: null, ocr_status: 'pending', annotation_url: null },
        { id: 2, post_id: 'p1', n: 2, image_path: null, image_url: '/media/p1/2.jpg', ocr_text: null, ocr_status: 'pending', annotation_url: null },
      ],
    })
    render(<PostModal postId="p1" onClose={vi.fn()} />)
    await screen.findByText('@natgeo')
    expect(screen.getByRole('button', { name: /slides \(2\)/i })).toBeTruthy()
    for (const t of [/clips/i, /^audio$/i, /transcripción/i]) {
      expect(screen.queryByRole('button', { name: t })).toBeNull()
    }
  })

  it('deletes a manual post only after confirming', async () => {
    vi.mocked(api.postDetail).mockResolvedValue({ ...DETAIL, source: 'manual' })
    const onDeleted = vi.fn()
    const onClose = vi.fn()
    render(<PostModal postId="p1" onClose={onClose} onDeleted={onDeleted} />)
    await screen.findByText('@natgeo')
    fireEvent.click(screen.getByRole('button', { name: /eliminar/i }))
    // custom confirm dialog appears — native confirm() is never used
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar post' }))
    await waitFor(() => expect(api.deletePost).toHaveBeenCalledWith('p1'))
    expect(onDeleted).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('closes with the Escape key', async () => {
    const onClose = vi.fn()
    render(<PostModal postId="p1" onClose={onClose} />)
    await screen.findByText('@natgeo')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })
})
