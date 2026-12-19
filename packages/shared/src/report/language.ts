export interface LanguageSample {
  lang: string | null
  text: string
}

const LATIN = /\p{Script=Latin}/gu
const LETTER = /\p{L}/gu

// The first version of the report reads English sites only (the PDF font and the questions are English). A site is
// English when its home page does not declare another language and at least 80% of the letters in the sampled
// text are Latin. With no letters at all (a page built by script) there is nothing to judge, so it is not refused.
export function isMostlyEnglish(samples: LanguageSample[]): boolean {
  const home = samples[0]
  if (home?.lang && !/^en(?:[-_]|$)/i.test(home.lang.trim())) return false
  const text = samples.map((s) => s.text).join(' ')
  const letters = text.match(LETTER)?.length ?? 0
  if (letters === 0) return true
  const latin = text.match(LATIN)?.length ?? 0
  return latin / letters >= 0.8
}
