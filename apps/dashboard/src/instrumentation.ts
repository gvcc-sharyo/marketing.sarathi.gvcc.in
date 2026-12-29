import type { Instrumentation } from 'next'
import { createServerErrorReporter } from './errors/server'

const report = createServerErrorReporter()

// Next.js calls this for an error it caught while answering a request.
export const onRequestError: Instrumentation.onRequestError = (error, request) => report(error, request)
