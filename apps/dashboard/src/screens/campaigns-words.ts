import { ApiError } from '../api/client'

// The words of Campaigns (docs/mockups/c-campaigns.html).
export type CampaignState = 'connect' | 'setting_up' | 'working' | 'paused' | 'ended'

export const STATE_WORDS: Record<CampaignState, string> = {
  connect: 'Connect to start',
  setting_up: 'Setting up',
  working: 'Working',
  paused: 'Paused',
  ended: 'Ended',
}
export const STATE_TAG: Record<CampaignState, string> = {
  connect: 'warn',
  setting_up: 'info',
  working: 'ok',
  paused: 'warn',
  ended: '',
}

export const NO_ADS = 'No ads'
export const NOT_STARTED = 'Not started'
export const NO_RESULTS = 'Nothing yet'
export const MONEY_HIDDEN = 'Only the owner and brand admins see money.'
export const FOOTNOTE =
  'Reach, site visits and cost per visit, an ad’s own page, and suggestions to move money between ads appear here once your posts and ads are running. Nothing changes until you approve it.'

export const pauseAsk = (platformName: string) =>
  `Pause ${platformName}? No new posts are planned for it until you start it again. What is already made or approved stays as it is.`

export function controlProblem(error: unknown, action: 'pause' | 'resume', platformName: string): string {
  if (error instanceof ApiError && error.status === 403)
    return 'Only the owner and brand admins can pause or start a platform.'
  if (error instanceof ApiError && error.code === 'wrong_state') return error.message
  return `Could not ${action} ${platformName}. Try again.`
}
