import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmDialog, useConfirmDialog } from './ConfirmDialog'

function Harness({ onResult }: { onResult: (ok: boolean) => void }) {
  const { confirm, dialog } = useConfirmDialog()
  return (
    <>
      <button
        onClick={() =>
          confirm({ title: 'Borrar algo', description: 'Línea 1\nLínea 2', tone: 'danger' }).then(onResult)
        }
      >
        abrir
      </button>
      {dialog}
    </>
  )
}

describe('ConfirmDialog', () => {
  it('renders nothing when closed', () => {
    const { container } = render(
      <ConfirmDialog open={false} title="t" onConfirm={() => {}} onCancel={() => {}} />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders title, description and both actions when open', () => {
    render(
      <ConfirmDialog
        open
        title="Eliminar página"
        description={'Se borrará todo.\nNo se puede deshacer.'}
        confirmLabel="Eliminar"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    )
    const dlg = screen.getByRole('alertdialog')
    expect(dlg.textContent).toContain('Eliminar página')
    expect(dlg.textContent).toContain('Se borrará todo.')
    expect(screen.getByRole('button', { name: 'Eliminar' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeTruthy()
  })

  it('resolves true on confirm and false on cancel', async () => {
    const results: boolean[] = []
    const onResult = (ok: boolean) => results.push(ok)
    render(<Harness onResult={onResult} />)

    fireEvent.click(screen.getByRole('button', { name: 'abrir' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar' }))
    await waitFor(() => expect(results).toEqual([true]))

    fireEvent.click(screen.getByRole('button', { name: 'abrir' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(results).toEqual([true, false]))
  })

  it('closes with Escape and resolves false', async () => {
    const results: boolean[] = []
    render(<Harness onResult={(ok) => results.push(ok)} />)
    fireEvent.click(screen.getByRole('button', { name: 'abrir' }))
    await screen.findByRole('alertdialog')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(results).toEqual([false]))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('closes when clicking the backdrop', async () => {
    const results: boolean[] = []
    render(<Harness onResult={(ok) => results.push(ok)} />)
    fireEvent.click(screen.getByRole('button', { name: 'abrir' }))
    const dlg = await screen.findByRole('alertdialog')
    fireEvent.mouseDown(dlg.parentElement!)
    await waitFor(() => expect(results).toEqual([false]))
  })
})
