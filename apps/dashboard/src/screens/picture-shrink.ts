// A picture over the platform's 3 MB is made smaller in the browser before it is sent: scaled down and saved as a JPEG,
// a little more each try, until it fits. A phone photo is often 4 to 8 MB; asking people to resize it first would be a
// chore. Transparency becomes white (a JPEG has none), and the turn a phone stored in the file is applied.

const STEPS = [
  { edge: 2560, quality: 0.86 },
  { edge: 2048, quality: 0.8 },
  { edge: 1600, quality: 0.74 },
  { edge: 1200, quality: 0.68 },
] as const

export const SHRUNK_NAME = (name: string): string => `${name.replace(/\.[a-z0-9]{2,5}$/i, '')}.jpg`

// The smaller picture, or null when this browser cannot read or draw the file, or no try made it small enough.
export async function shrinkPicture(file: File, maxBytes: number): Promise<File | null> {
  if (typeof createImageBitmap !== 'function') return null
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    return null
  }
  try {
    for (const step of STEPS) {
      const scale = Math.min(1, step.edge / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext('2d')
      if (context === null) return null
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', step.quality),
      )
      if (blob !== null && blob.size > 0 && blob.size <= maxBytes)
        return new File([blob], SHRUNK_NAME(file.name), { type: 'image/jpeg' })
    }
    return null
  } finally {
    bitmap.close()
  }
}
