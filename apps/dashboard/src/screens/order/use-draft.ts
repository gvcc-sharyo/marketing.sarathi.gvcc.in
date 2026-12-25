'use client'
import { useCallback, useEffect, useState } from 'react'
import { emptyDraft, loadDraft, saveDraft, type Draft } from './order-draft'

// The shop choices of this tab. `ready` turns true once they have been read from the tab's storage, so a screen
// does not draw an empty order for a moment first.
export function useDraft(brandId: string): {
  draft: Draft
  ready: boolean
  change: (next: Partial<Draft>) => void
} {
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    setDraft(loadDraft(brandId))
    setReady(true)
  }, [brandId])
  const change = useCallback(
    (next: Partial<Draft>) =>
      setDraft((current) => {
        const merged = { ...current, ...next }
        saveDraft(brandId, merged)
        return merged
      }),
    [brandId],
  )
  return { draft, ready, change }
}
