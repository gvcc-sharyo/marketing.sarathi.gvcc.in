import { describe, expect, it } from 'vitest'
import { detailParts } from '../src/screens/audit-words'

describe('the details of an audit entry', () => {
  it('reads as words, drops what is empty and keeps the ids out of the way', () => {
    expect(
      detailParts({
        source: 'monthly',
        rerunOf: null,
        reportId: '6c77c301-7cb4-4c81-8551-1a0fbe6dce41',
        selfServe: true,
        lock_keys: ['a', 'b'],
        sha: 'ab'.repeat(32),
        note: '',
        other: [],
      }),
    ).toEqual({
      text: 'Source: monthly, Self serve: yes, Lock keys: a, b',
      ids: `Report id: 6c77c301-7cb4-4c81-8551-1a0fbe6dce41, Sha: ${'ab'.repeat(32)}`,
    })
  })

  it('shows a change from one value to another, and nothing for nothing', () => {
    expect(detailParts({ from: 'viewer', to: 'approver' })).toEqual({ text: 'viewer → approver', ids: '' })
    expect(detailParts(null)).toEqual({ text: '', ids: '' })
    expect(detailParts('a note')).toEqual({ text: 'a note', ids: '' })
    expect(detailParts({ count: 0, open: false })).toEqual({ text: 'Count: 0, Open: no', ids: '' })
  })
})
