import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => cleanup())

// recharts' ResponsiveContainer needs ResizeObserver — jsdom doesn't provide it
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}

// jsdom doesn't implement smooth scrolling or media playback — stub no-ops so
// components that seek/play video don't throw in tests.
Element.prototype.scrollIntoView = () => {}
window.HTMLMediaElement.prototype.load = () => {}
window.HTMLMediaElement.prototype.pause = () => {}
window.HTMLMediaElement.prototype.play = function () {
  return Promise.resolve()
}
