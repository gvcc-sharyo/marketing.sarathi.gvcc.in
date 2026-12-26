// A copy of `competitorDomain` in packages/shared/src/report/schema.ts, the rule the core applies (the dashboard
// does not depend on @mkt/shared, R33). Keep the two in step; the dashboard test holds the same cases.
export function competitorDomain(input: string): string {
  let s = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
  s = s.split(/[/?#]/, 1)[0] ?? ''
  s = s.slice(s.lastIndexOf('@') + 1)
  s = s.replace(/:\d*$/, '').replace(/\.+$/, '')
  return s.replace(/^www\./, '')
}
