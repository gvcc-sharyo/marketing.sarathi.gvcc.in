import { apiBytes } from '../api/client'
import { photoReply } from '../api/schemas'

// A finished picture (made elsewhere, for example in Canva, with its words already in it) is added to the brand's
// library as a kind of its own. It may be up to 3 MB; a photo stays at 1.5 MB.
export const FINISHED_MAX_BYTES = 3_145_728
export const FINISHED_TOO_LARGE = 'That picture is larger than 3 MB. Save it smaller and choose it again.'
export const FINISHED_WORDS = 'Describe the picture in a few words, for people who cannot see it.'

export function uploadFinished(brandId: string, file: File, alt: string, post: string) {
  return apiBytes(photoReply, `/brands/${brandId}/photos`, file, {
    'x-file-name': encodeURIComponent(file.name.slice(0, 80)),
    'x-photo-kind': 'finished',
    'x-photo-alt': encodeURIComponent(alt.trim()),
    ...(post.trim() === '' ? {} : { 'x-photo-subject': encodeURIComponent(post.trim()) }),
  })
}
