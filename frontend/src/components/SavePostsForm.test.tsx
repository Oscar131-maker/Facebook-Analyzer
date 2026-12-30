import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Job } from '../types'
import SavePostsForm from './SavePostsForm'

vi.mock('../api', () => ({
  api: { savePosts: vi.fn(), jobs: vi.fn().mockResolvedValue([]) },
  pollJob: vi.fn(),
}))

import { api, pollJob } from '../api'

const GOOD = 'https://www.facebook.com/reel/ABC123/'
const BAD = 'https://example.com/not-facebook'

describe('SavePostsForm', () => {
  beforeEach(() => vi.clearAllMocks())

  it('warns about non-Facebook URLs and only sends valid ones', async () => {
    vi.mocked(api.savePosts).mockResolvedValue({ job_id: 'j1' })
    vi.mocked(pollJob).mockResolvedValue({
      id: 'j1', kind: 'scrape', status: 'done', detail: '1/1 posts saved', username: null,
    } as Job)
    const onDone = vi.fn()

    render(<SavePostsForm onDone={onDone} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: `${BAD}\n${GOOD}` } })

    expect(screen.getByText(/no son de post/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /guardar y analizar/i }))
    await waitFor(() => expect(api.savePosts).toHaveBeenCalledWith([GOOD]))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
  })

  it('accepts post/reel/fb.watch URL variants', () => {
    render(<SavePostsForm onDone={vi.fn()} />)
    const urls = [
      'https://www.facebook.com/pagina/posts/123456789',
      'https://facebook.com/reel/987654321',
      'https://fb.watch/abc123/',
    ]
    fireEvent.change(screen.getByRole('textbox'), { target: { value: urls.join('\n') } })
    expect(screen.queryByText(/no son de post/)).toBeNull()
    expect(screen.getByRole('button', { name: /guardar y analizar \(3\)/i })).toBeTruthy()
  })
})
