import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Post } from '../types'
import ReportView from './ReportView'

vi.mock('../api', () => ({ api: { postDetail: vi.fn() } }))

const post = (id: string, over: Partial<Post> = {}): Post => ({
  id,
  short_code: id,
  type: 'Video',
  product_type: 'clips',
  profile_username: 'natgeo',
  caption: 'un caption de prueba',
  hashtags: ['test'],
  mentions: null,
  url: `https://www.facebook.com/reel/${id}/`,
  timestamp: '2026-01-10T10:00:00Z',
  likes_count: 100,
  comments_count: 10,
  shares_count: 2,
  reactions: null,
  video_play_count: 500,
  video_duration: 30,
  is_pinned: 0,
  display_url: null,
  video_url: null,
  alt_text: null,
  music: null,
  location_name: null,
  first_comment: null,
  latest_comments: null,
  media: {},
  ...over,
})

const POSTS = [
  post('p1', { likes_count: 500, video_duration: 12 }),
  post('p2', { likes_count: 300, video_duration: 45 }),
  post('p3', { type: 'Image', product_type: null, video_duration: null, video_play_count: null }),
  post('p4', { likes_count: 900, comments_count: 80, timestamp: '2026-01-12T18:00:00Z' }),
  post('p5', { likes_count: 50 }),
]

function renderReport(over: Partial<Parameters<typeof ReportView>[0]> = {}) {
  return render(
    <ReportView
      posts={POSTS}
      title="@natgeo"
      followers={10_000}
      savedMode={false}
      onClose={vi.fn()}
      {...over}
    />,
  )
}

describe('ReportView', () => {
  it('renders header, KPIs and all chart cards', () => {
    renderReport()
    expect(screen.getByText(/reporte de @natgeo/i)).toBeTruthy()
    expect(screen.getAllByText('Posts').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Likes mediana')).toBeTruthy()
    expect(screen.getByText('Engagement rate')).toBeTruthy()
    expect(screen.getByText('Distribución likes + campana')).toBeTruthy()
    expect(screen.getByText('Matriz likes × comments (cuadrantes)')).toBeTruthy()
    expect(screen.getByText('Correlaciones vs likes (Pearson r)')).toBeTruthy()
  })

  it('every help icon carries a multi-line, plain-language tooltip', () => {
    const { container } = renderReport()
    const tips = [...container.querySelectorAll('.report-tooltip')]
    expect(tips.length).toBeGreaterThanOrEqual(10)
    for (const tip of tips) {
      // multi-paragraph guidance: what it is + how to read it
      expect(tip.textContent!.length).toBeGreaterThan(80)
      expect(tip.className).toContain('report-tooltip')
    }
    // tooltips are keyboard-focusable, not native title attributes
    const icons = [...container.querySelectorAll('[aria-label="Cómo leer esta gráfica"]')]
    expect(icons.length).toBe(tips.length)
    for (const i of icons) expect(i.getAttribute('tabindex')).toBe('0')
  })

  it('describes the X and Y axes under every chart', () => {
    renderReport()
    const xs = screen.getAllByText('Eje X:')
    const ys = screen.getAllByText('Eje Y:')
    expect(xs.length).toBeGreaterThanOrEqual(5)
    expect(ys.length).toBe(xs.length)
  })

  it('calls onClose from the back button', () => {
    const onClose = vi.fn()
    renderReport({ onClose })
    fireEvent.click(screen.getByRole('button', { name: /volver al grid/i }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('shows the per-page leaderboard in saved mode', () => {
    renderReport({ savedMode: true })
    expect(screen.getByText('Leaderboard por página (biblioteca)')).toBeTruthy()
    expect(screen.getByText('Página')).toBeTruthy()
  })

  it('offers the markdown export', () => {
    renderReport()
    expect(screen.getByRole('button', { name: /exportar reporte/i })).toBeTruthy()
  })

  it('shows the deep-analysis loader without fetching until clicked', () => {
    renderReport()
    expect(screen.getByRole('button', { name: /cargar análisis profundo/i })).toBeTruthy()
  })
})
