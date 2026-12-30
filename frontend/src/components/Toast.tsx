import { useEffect } from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'

export type ToastKind = 'success' | 'error' | 'info'

const KIND_STYLE: Record<ToastKind, { icon: typeof Info; classes: string }> = {
  success: {
    icon: CheckCircle2,
    classes: 'border-emerald-500/40 bg-emerald-950/90 text-emerald-100',
  },
  error: {
    icon: AlertCircle,
    classes: 'border-red-500/40 bg-red-950/90 text-red-100',
  },
  info: {
    icon: Info,
    classes: 'border-accent/40 bg-slate-950/90 text-gray-100',
  },
}

/** Non-blocking replacement for window.alert(). */
export default function Toast({
  message,
  kind = 'info',
  onClose,
  duration = 5000,
}: {
  message: string
  kind?: ToastKind
  onClose: () => void
  duration?: number
}) {
  useEffect(() => {
    if (duration <= 0) return
    const id = window.setTimeout(onClose, duration)
    return () => window.clearTimeout(id)
  }, [duration, onClose])

  const { icon: Icon, classes } = KIND_STYLE[kind]
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={`fixed bottom-5 right-5 z-[95] flex max-w-md items-start gap-3 rounded-xl border p-4 shadow-pop backdrop-blur ${classes}`}
    >
      <Icon size={18} className="mt-0.5 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 whitespace-pre-line text-sm leading-relaxed">{message}</p>
      <button
        type="button"
        onClick={onClose}
        aria-label="Cerrar aviso"
        className="rounded-md p-1 opacity-70 hover:bg-white/10 hover:opacity-100"
      >
        <X size={15} aria-hidden />
      </button>
    </div>
  )
}
