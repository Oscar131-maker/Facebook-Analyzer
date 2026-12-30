import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import Toast from './Toast'

describe('Toast', () => {
  it('renders the message with a status role for info', () => {
    render(<Toast message="Todo bien" kind="info" onClose={() => {}} />)
    expect(screen.getByRole('status').textContent).toContain('Todo bien')
  })

  it('uses an alert role for errors and preserves line breaks', () => {
    render(<Toast message={'Falló la subida.\nHTTP 500'} kind="error" onClose={() => {}} />)
    const el = screen.getByRole('alert')
    expect(el.textContent).toContain('Falló la subida.')
    expect(el.querySelector('p')?.className).toContain('whitespace-pre-line')
  })

  it('closes on the X button', () => {
    const onClose = vi.fn()
    render(<Toast message="x" kind="success" onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: /cerrar aviso/i }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('auto-closes after the duration', () => {
    vi.useFakeTimers()
    try {
      const onClose = vi.fn()
      render(<Toast message="x" onClose={onClose} duration={1000} />)
      expect(onClose).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1100)
      expect(onClose).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not auto-close when duration is 0', () => {
    vi.useFakeTimers()
    try {
      const onClose = vi.fn()
      render(<Toast message="x" onClose={onClose} duration={0} />)
      vi.advanceTimersByTime(60_000)
      expect(onClose).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
