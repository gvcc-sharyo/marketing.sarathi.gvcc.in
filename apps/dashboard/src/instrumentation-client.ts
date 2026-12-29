import { reportScreenError } from './errors/report'

// Runs in the browser before the screens do: what nothing else caught is reported.
window.addEventListener('error', (event) => reportScreenError(event.error))
window.addEventListener('unhandledrejection', (event) => reportScreenError(event.reason))
