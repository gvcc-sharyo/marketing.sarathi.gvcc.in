// The connection service's log. A line holds an event name and a few plain fields from a fixed list, and nothing
// else: no token, no request body and no error message can be put in one (an error is reduced to its name).
const FIELDS = new Set(['brandId', 'connectionId', 'actionId', 'platform', 'status', 'code', 'count'])

export type LogFields = Record<string, string | number | boolean | null | undefined>
export type Log = (event: string, fields?: LogFields, error?: unknown) => void

export const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'Error')

export function createLog(write: (line: string) => void = (line) => console.log(line)): Log {
  return (event, fields = {}, error) => {
    const line: Record<string, unknown> = { event, at: new Date().toISOString() }
    for (const [key, value] of Object.entries(fields))
      if (FIELDS.has(key) && value !== undefined) line[key] = value
    if (error !== undefined) line.error = errorName(error)
    write(JSON.stringify(line))
  }
}
