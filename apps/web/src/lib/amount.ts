/**
 * A typed number as plain digits with a dot, or null when it is not one. Many phone keypads offer a
 * comma as the only decimal sign, so a comma is never just dropped: "0,5" must not become 5.
 */
export function decimal(text: string, strict = false): string | null {
  const t = text.trim()
  if (/^(\d+\.?\d*|\.\d+)$/.test(t)) return t
  if (/^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(t)) {
    // "1,250" is 1250 to one reader and 1.25 to the next. With real money that is a question, not a guess.
    if (strict && /^\d+,\d{3}$/.test(t)) return null
    return t.replaceAll(',', '')
  }
  return /^\d*,\d+$/.test(t) ? t.replace(',', '.') : null
}
