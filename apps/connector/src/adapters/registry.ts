import type { AdapterPlatform } from '@mkt/shared'
import type { ConnectorConfig } from '../config.ts'
import { createLinkedinBackend } from './real/linkedin.ts'
import { createMetaBackend } from './real/meta.ts'
import { createStandInBackend } from './standin-backend.ts'
import type { ChannelBackend } from './types.ts'

// Which backend speaks for a connection: by its mode and platform. A stand-in connection can only exist where the
// configuration allows stand-ins and names the stand-in platform (R151).
export function backendFor(
  mode: 'real' | 'standin',
  platform: AdapterPlatform,
  config: Pick<ConnectorConfig, 'allowStandIn' | 'standInUrl' | 'live'>,
  options: { fetch?: typeof fetch; timeoutMs?: number } = {},
): ChannelBackend {
  if (mode === 'standin') {
    if (!config.allowStandIn || config.standInUrl === undefined)
      throw new Error('stand-in connections are not allowed here')
    return createStandInBackend({ baseUrl: config.standInUrl, platform, ...options })
  }
  if (platform === 'linkedin') return createLinkedinBackend({ live: config.live.linkedin, ...options })
  return createMetaBackend({ platform, live: config.live[platform], ...options })
}
