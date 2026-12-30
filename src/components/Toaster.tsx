/** The app's one toast. Mounted once in App (QA #3 / #40: the client page and sign-in had none, so their errors never showed). */
import { useEffect, useState } from 'react'
import { onToast } from '../lib/toast'

export function Toaster() {
  const [message, setMessage] = useState<string | null>(null)
  useEffect(() => {
    let timer = 0
    onToast((m) => {
      setMessage(m)
      window.clearTimeout(timer)
      // Longer messages stay longer (server refusals can be a sentence or two).
      timer = window.setTimeout(() => setMessage(null), Math.min(8000, 2600 + m.length * 35))
    })
    return () => window.clearTimeout(timer)
  }, [])
  if (!message) return null
  return (
    <div role="status" aria-live="polite" className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[80] max-w-[calc(100vw-2rem)] bg-ink text-white text-sm font-medium px-4 py-2.5 rounded-lg shadow-float menu-in flex items-center gap-2">
      <span className="w-1.5 h-1.5 rounded-full bg-lime shrink-0" />
      {message}
    </div>
  )
}
