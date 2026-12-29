// A picture that holds an AI-made photo says so on its face (IT Rules, February 2026): a mark in the top corner of the
// photo. The same attribute tells the download (publishing/media.ts) to say so inside the file too.
export const AI_MARK = 'data-ai-generated="true"'

export function markAiGenerated(svg: string): string {
  const width = Number(/viewBox="0 0 (\d+) \d+"/.exec(svg)?.[1] ?? 1080)
  const mark =
    `<g ${AI_MARK}><rect x="${width - 252}" y="24" width="228" height="52" rx="26" fill="#000000" fill-opacity="0.62"/>` +
    `<text x="${width - 138}" y="59" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="27" fill="#ffffff">AI-generated</text></g>`
  return svg.replace(/<\/svg>\s*$/, `${mark}</svg>`)
}
