/**
 * QA #10: payment terms text that only lists payment stages (« Mise de fond à la signature : 15 % » …, one percentage
 * per line). With a schedule on the quote the PDF prints the schedule's table, so such text printed the terms twice.
 */
export function termsListStages(terms: string | null | undefined) {
  const lines = (terms ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  return lines.length > 0 && lines.every((l) => (l.match(/\d+(?:[.,]\d+)?\s*%/g) ?? []).length === 1)
}
