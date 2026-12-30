/** Statuses a signed quote can still take (QA #71: going back to « En soumission » left it signed underneath). */
export const AFTER_SIGNING = ['Signé', 'Payé', 'Terminé']
/** The quote was accepted (signed online, at the office, or already in an after-signing status). */
export const isSignedRecord = (q: { status: string; signature?: unknown; officeAcceptance?: unknown } | undefined) =>
  !!q && (AFTER_SIGNING.includes(q.status) || !!q.signature || !!q.officeAcceptance)
/** Whether a quote may be set to `status`: a signed one only moves among the after-signing statuses. */
export const canSetStatus = (q: Parameters<typeof isSignedRecord>[0], status: string) => !isSignedRecord(q) || AFTER_SIGNING.includes(status)
