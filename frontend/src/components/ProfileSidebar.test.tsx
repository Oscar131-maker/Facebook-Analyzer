import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Profile } from '../types'
import ProfileSidebar from './ProfileSidebar'

const PROFILES: Profile[] = [
  {
    username: 'natgeo',
    full_name: 'Nat Geo',
    biography: null,
    followers_count: 1000,
    follows_count: null,
    posts_count: null,
    profile_pic_url: null,
    url: 'https://www.facebook.com/natgeo/',
    language: 'en',
    scraped_at: '2026-01-01T00:00:00Z',
    stored_posts: 7,
  },
]

function renderSidebar(over: Partial<Parameters<typeof ProfileSidebar>[0]> = {}) {
  const props = {
    profiles: PROFILES,
    active: null,
    onSelect: vi.fn(),
    savedCount: 0,
    onSelectSaved: vi.fn(),
    onDeleteProfile: vi.fn(),
    logsActive: false,
    onSelectLogs: vi.fn(),
    addActive: false,
    onAddAccount: vi.fn(),
    ...over,
  }
  return { props, ...render(<ProfileSidebar {...props} />) }
}

describe('ProfileSidebar', () => {
  it('shows "Agregar nueva cuenta" as the first action, before saved posts', () => {
    renderSidebar()
    const add = screen.getByRole('button', { name: /agregar nueva cuenta/i })
    const saved = screen.getByRole('button', { name: /posts guardados/i })
    // DOCUMENT_POSITION_FOLLOWING = `saved` comes after `add` in the DOM
    expect(add.compareDocumentPosition(saved) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('calls onAddAccount and marks the button as current when active', () => {
    const { props } = renderSidebar({ addActive: true })
    const add = screen.getByRole('button', { name: /agregar nueva cuenta/i })
    expect(add.getAttribute('aria-current')).toBe('page')
    fireEvent.click(add)
    expect(props.onAddAccount).toHaveBeenCalledOnce()
  })

  it('lists profiles and fires onSelect', () => {
    const { props } = renderSidebar()
    fireEvent.click(screen.getByRole('button', { name: /nat geo/i }))
    expect(props.onSelect).toHaveBeenCalledWith('natgeo')
  })

  it('filters profiles by the search box', () => {
    renderSidebar()
    fireEvent.change(screen.getByRole('searchbox', { name: /buscar página/i }), {
      target: { value: 'otra' },
    })
    expect(screen.queryByRole('button', { name: /nat geo/i })).toBeNull()
    expect(screen.getByText(/ninguna página coincide/i)).toBeTruthy()
  })
})
