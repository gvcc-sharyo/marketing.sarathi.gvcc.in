import { createReportHandler } from '../../errors/server'

// Not under /api: the reverse proxy sends /api to the core, and this belongs to the dashboard.
const handle = createReportHandler()

export function POST(request: Request): Promise<Response> {
  return handle(request)
}
