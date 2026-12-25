import { ApiError } from '../api/client'

// The words of the Content library: where the owner's own pictures and videos are kept and added.

export const TITLE = 'Content'
export const INTRO = 'Your own pictures and videos, and what the AI tools have made for you.'

export const DROP_TITLE = 'Drop pictures and videos here, or choose files'
export const TYPES_LINE =
  'JPEG, PNG or WebP pictures and MP4, MOV or WebM videos, up to 100 MB each. A picture over 3 MB is made smaller when you add it. Each file is checked when you add it.'
export const WILL_SHRINK = 'Over 3 MB. It will be made smaller, as a JPEG, when you add it.'
export const SHRINKING = 'Making it smaller…'
export const SHRINK_FAILED =
  'This picture could not be made smaller than 3 MB here. Save it smaller on your device and choose it again.'
export const RIGHTS = 'I have the right to use these files.'
export const RIGHTS_NEEDED = 'Tick the box to say you have the right to use these files, then add them.'
export const NO_FILES_CHOSEN = 'Choose at least one file you can add.'
export const VIEWER_NOTE = 'Only the owner and brand admins can add or remove files.'

export const TAB_UPLOADS = 'Your uploads'
export const TAB_AI = 'Made with AI'
export const TAB_ESTIMATES = 'Estimates'

export const UPLOADS_EMPTY_TITLE = 'No files yet'
export const UPLOADS_EMPTY_TEXT =
  'Add a picture or a video of your products, your farm, your team. Posts can use it exactly as it is.'
export const AI_EMPTY_TITLE = 'Nothing has been made with AI yet'
export const AI_EMPTY_TEXT =
  'Pictures, videos and posters that the AI tools make for you will appear here, with what each one cost. Nothing is made until you say yes.'
export const ESTIMATES_EMPTY_TITLE = 'No estimates are waiting'
export const ESTIMATES_EMPTY_TEXT =
  'When an AI tool needs your yes before it makes something, its estimate appears here first.'

export const FOOTNOTE =
  'Every file is checked for type and size when you add it. Approving a post that uses a file approves that exact file.'

export const CHECKED = 'Checked: passed'
export const VIDEO_BADGE = 'Video'
export const NOT_USED = 'Not used yet'
export const usedLine = (n: number): string =>
  n === 0 ? NOT_USED : n === 1 ? 'Used in 1 post' : `Used in ${n} posts`
export const shownLine = (shown: number, total: number): string =>
  shown >= total ? '' : `${shown} of ${total} shown. `

export const addButton = (n: number): string => (n === 1 ? 'Add 1 file' : `Add ${n} files`)
export const MAX_STAGED = 20
export const TOO_MANY = `You can add ${MAX_STAGED} files at a time. The rest were left out; add them next.`

export const megabytes = (bytes: number): string =>
  `${Math.max(0.1, Math.ceil((bytes / 1_048_576) * 10) / 10)} MB`

export type FileKind = 'picture' | 'video'
const PICTURE = /\.(jpe?g|png|webp)$/i
const VIDEO = /\.(mp4|mov|webm)$/i
export function kindOfFile(file: { name: string; type: string }): FileKind | null {
  if (/^image\/(jpeg|png|webp)$/.test(file.type) || PICTURE.test(file.name)) return 'picture'
  if (/^video\/(mp4|quicktime|webm)$/.test(file.type) || VIDEO.test(file.name)) return 'video'
  return null
}

// A picture over what the platform keeps is made smaller in the browser first (up to the limit for any file).
export function needsShrink(
  file: { name: string; type: string; size: number },
  limits: { pictureMaxBytes: number },
): boolean {
  return kindOfFile(file) === 'picture' && file.size > limits.pictureMaxBytes
}

// What is wrong with a file before it is sent, in plain words; null when it may be added. The platform checks again
// by the file's own bytes.
export function fileProblem(
  file: { name: string; type: string; size: number },
  limits: { pictureMaxBytes: number; videoMaxBytes: number },
): string | null {
  const kind = kindOfFile(file)
  if (kind === null)
    return 'This type of file is not accepted. Use JPEG, PNG or WebP for pictures, MP4, MOV or WebM for videos.'
  if (file.size === 0) return 'This file is empty.'
  // Every file is up to the larger limit; a picture over its own is made smaller when it is added.
  const max = limits.videoMaxBytes
  if (file.size > max)
    return `This ${kind} is ${megabytes(file.size)}. The limit is ${megabytes(max)}. Save it smaller and choose it again.`
  return null
}

export function addProblem(error: unknown): string {
  if (error instanceof ApiError && error.status === 0) return 'The platform could not be reached. Try again.'
  if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.message)
    return error.message
  return 'This file could not be added. Try again in a moment.'
}

export function removeProblem(error: unknown): string {
  if (error instanceof ApiError && error.status === 0) return 'The platform could not be reached. Try again.'
  if (error instanceof ApiError && error.status === 403)
    return 'Only the owner and brand admins can remove files.'
  if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.message)
    return error.message
  return 'That file could not be removed. Try again in a moment.'
}

export const removedLine = (title: string): string =>
  `${title} is removed. No new post will use it. Posts already made keep it.`
export const addedLine = (n: number): string => (n === 1 ? '1 file is added.' : `${n} files are added.`)
