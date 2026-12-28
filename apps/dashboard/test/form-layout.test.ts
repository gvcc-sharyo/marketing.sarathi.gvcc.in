import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('fields side by side', () => {
  it('keep their label and box at the top, so a hint under one does not stretch its neighbour', () => {
    const css = readFileSync(join(process.cwd(), 'apps/dashboard/src/styles/globals.css'), 'utf8')
    const field = /^\.field \{([^}]*)\}/m.exec(css)?.[1]
    expect(field).toContain('align-content: start;')
  })
})
