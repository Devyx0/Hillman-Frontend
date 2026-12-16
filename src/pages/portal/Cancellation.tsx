import { useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Check, Clock, LoaderCircle, Mail, Phone } from 'lucide-react'
import { Notice } from '../../components/states'
import { Dropdown } from '../../components/dropdown'
import { API_MODE } from '../../api/config'
import { errorMessage } from '../../api/http'
import type { CancelReason } from '../../api/endpoints'
import { publicCancel } from '../../data/portal-public'
import { toast } from '../../lib/toast'
import { fullName } from '../../data/mock'
import { setQuoteStatus, updateQuote, type QuoteRecord } from '../../data/store'
import { locale, t } from '../../i18n'
import { cn } from '../../lib/utils'
import { SignaturePad } from './parts'
import { CANCELLATION_DAYS, cancellationDeadline, canCancel } from './pricing'
import { PortalError, PortalFooter, PortalFrame, PortalNotFound, PortalSkeleton, clientAddress, companyInfo, formatSignedAt, portalHref, usePortalCompany, usePortalQuote } from './shell'

const CANCEL_REASONS: [CancelReason, string][] = [
  ['price_too_high', 'Prix trop élevé'],
  ['timeline_too_long', 'Délai trop long'],
  ['chose_other_contractor', 'Autre entrepreneur choisi'],
  ['project_postponed', 'Projet reporté'],
  ['other', 'Autre raison'],
]

/** Reason recorded on the quote when the consumer cancels. */
const CANCEL_REASON = 'Résolution (art. 58 LPC)'

const longDate = (d: Date | string) => new Date(d).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' })

/**
 * Consumer's cancellation form (`/portail/:no/annulation`): "Formulaire de résolution" under art. 58 of the
 * Consumer Protection Act, open for 10 days after signing.
 */
export default function Cancellation() {
  const { no } = useParams()
  const { state, quote: q, client, retry, token, extras, applyPublic } = usePortalQuote(no)
  if (state === 'loading') return <PortalSkeleton />
  if (state === 'error') return <PortalError onRetry={retry} />
  if (!q || !client) return <PortalNotFound no={no} />
  // Client's link with the backend: the window and the request as the server has them (the status does not change).
  const server = API_MODE && token ? extras?.cancellation : undefined
  const phone = companyInfo(q.company).phone
  return (
    <PortalFrame company={q.company} className="max-w-3xl">
      <Link to={portalHref(token, q.no)} className="btn btn-sm btn-ghost -ml-2">
        <ArrowLeft className="w-4 h-4" />
        {t('Retour')}
      </Link>
      {API_MODE && token ? (
        server?.requested_at ? (
          <Requested q={q} at={server.requested_at} email={client.email} />
        ) : !server ? (
          <Closed title={t('Formulaire non disponible')}>{t('Le formulaire de résolution est offert seulement pour un contrat signé. Pour toute question, appelez-nous au {phone}.', { phone })}</Closed>
        ) : !server.can_request ? (
          <Closed title={t('Le délai de résolution est expiré')}>
            {t('Le délai de {n} jours pour résoudre ce contrat a pris fin le {date}. Pour toute question, appelez-nous au {phone}.', { n: CANCELLATION_DAYS, date: longDate(server.deadline), phone })}
          </Closed>
        ) : (
          <Form q={q} defaultName={fullName(client)} defaultAddress={clientAddress(q)} deadline={new Date(server.deadline)} onSend={async (reason, comment) => applyPublic(await publicCancel(token, reason, comment))} />
        )
      ) : q.cancellation ? (
        <Done q={q} email={client.email} />
      ) : !q.signature || q.status !== 'Signé' ? (
        <Closed title={t('Formulaire non disponible')}>{t('Le formulaire de résolution est offert seulement pour un contrat signé en ligne ou sur tablette. Pour toute question, appelez-nous au {phone}.', { phone: companyInfo(q.company).phone })}</Closed>
      ) : !canCancel(q) ? (
        <Closed title={t('Le délai de résolution est expiré')}>
          {t('Le délai de {n} jours pour résoudre ce contrat a pris fin le {date}. Pour toute question, appelez-nous au {phone}.', { n: CANCELLATION_DAYS, date: longDate(cancellationDeadline(q.signature.at)), phone: companyInfo(q.company).phone })}
        </Closed>
      ) : (
        <Form q={q} defaultName={fullName(client)} defaultAddress={clientAddress(q)} preview={API_MODE} />
      )}
      <PortalFooter company={q.company} />
    </PortalFrame>
  )
}

/**
 * `onSend`: the client's link with the backend (the request goes to the server with a reason). `preview`: the staff
 * preview with the backend (nothing is sent). Neither: the demo (the quote is marked declined on this device).
 */
function Form({ q, defaultName, defaultAddress, deadline, onSend, preview }: { q: QuoteRecord; defaultName: string; defaultAddress: string; deadline?: Date; onSend?: (reason: CancelReason, comment: string) => Promise<void>; preview?: boolean }) {
  const co = companyInfo(q.company, usePortalCompany(q.company))
  const signedAt = q.signature?.at ?? (deadline ? new Date(deadline.getTime() - CANCELLATION_DAYS * 864e5).toISOString() : new Date().toISOString())
  const signedOn = longDate(signedAt)
  const [name, setName] = useState(defaultName)
  const [address, setAddress] = useState(defaultAddress)
  const [reason, setReason] = useState('')
  const [why, setWhy] = useState<CancelReason | ''>('')
  const [signed, setSigned] = useState(false)
  const [agree, setAgree] = useState(false)
  const [sending, setSending] = useState(false)
  const ready = name.trim() && address.trim() && signed && agree && !sending && (!onSend || !!why)

  const submit = async () => {
    if (!ready) return
    if (preview && !onSend) return toast(t('Aperçu : le client envoie le formulaire d’ici, rien n’est envoyé.'))
    setSending(true)
    if (onSend) {
      try {
        // The name and address are on the quote already; the comment carries what the client wrote.
        await onSend(why as CancelReason, [reason.trim(), name.trim() !== defaultName.trim() ? name.trim() : '', address.trim() !== defaultAddress.trim() ? address.trim() : ''].filter(Boolean).join(' · '))
        window.scrollTo({ top: 0 })
      } catch (e) {
        toast(errorMessage(e))
        setSending(false)
      }
      return
    }
    updateQuote(q.id, { cancellation: { at: new Date().toISOString(), reason: reason.trim() || undefined } })
    setQuoteStatus(q.id, 'Refusé', { reason: CANCEL_REASON })
    window.scrollTo({ top: 0 })
  }

  return (
    <section className="bg-white rounded-2xl shadow-card p-5 md:p-8 space-y-6">
      <header className="text-center border-b border-hairline pb-5">
        <p className="eyebrow text-ink-mute">{t('Loi sur la protection du consommateur, article 58')}</p>
        <h1 className="text-2xl md:text-3xl font-semibold tracking-tight mt-2">{t('Formulaire de résolution')}</h1>
        <p className="text-sm text-ink-mute mt-2 max-w-lg mx-auto">{t('À remplir par le consommateur et à envoyer seulement s’il désire résoudre le contrat.')}</p>
      </header>

      <Notice tone="info">
        {onSend
          ? t('Vous pouvez résoudre ce contrat sans frais ni pénalité jusqu’au {date}.', { date: longDate(deadline ?? cancellationDeadline(signedAt)) })
          : t('Vous pouvez résoudre ce contrat sans frais ni pénalité jusqu’au {date}. Vous n’avez pas à donner de raison.', { date: longDate(cancellationDeadline(signedAt)) })}
      </Notice>

      <Block title={t('Destinataire (commerçant)')}>
        <Row k={t('Nom')} v={co.name} />
        <Row k={t('Adresse')} v={co.address} />
        <Row k={t('Téléphone')} v={co.phone} />
        <Row k={t('Courriel')} v={co.email} />
        <Row k={t('Licence RBQ')} v={co.rbq} />
      </Block>

      <Block title={t('Contrat')}>
        <Row k={t('Numéro du contrat')} v={q.no} />
        <Row k={t('Date du contrat')} v={signedOn} />
      </Block>

      <div className="rounded-xl bg-sand p-4 text-md leading-relaxed">
        {t('En vertu de l’article 58 de la Loi sur la protection du consommateur, je résous le contrat no {no} conclu le {date} avec {merchant}.', { no: q.no, date: signedOn, merchant: co.name })}
      </div>

      <Block title={t('Consommateur')}>
        <div className="grid gap-3">
          <label className="flex flex-col gap-1">
            <span className="label-caps">{t('Nom du consommateur')}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" className="form-input" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="label-caps">{t('Adresse du consommateur')}</span>
            <input value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="street-address" className="form-input" />
          </label>
          {onSend && (
            <label className="flex flex-col gap-1">
              <span className="label-caps">{t('Raison')}</span>
              <Dropdown className="form-input" value={why} onChange={(e) => setWhy(e.target.value as CancelReason)} placeholder={t('Choisir…')}>
                {CANCEL_REASONS.map(([k, label]) => (
                  <option key={k} value={k}>
                    {t(label)}
                  </option>
                ))}
              </Dropdown>
            </label>
          )}
          <label className="flex flex-col gap-1">
            <span className="label-caps">{onSend ? t('Commentaire (facultatif)') : t('Motif (facultatif)')}</span>
            <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="form-input h-auto py-2.5" />
          </label>
        </div>
      </Block>

      <Block title={t('Date et signature')}>
        <Row k={t('Date')} v={longDate(new Date())} />
        <div className="mt-3">
          <SignaturePad onChange={setSigned} />
        </div>
        <label className="flex items-start gap-2.5 text-sm text-ink-secondary mt-3">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="w-5 h-5 mt-0.5 accent-[var(--color-primary)] shrink-0" />
          {t('Je confirme vouloir résoudre ce contrat. Tout montant versé me sera remboursé dans les 15 jours (art. 60 LPC).')}
        </label>
      </Block>

      <button disabled={!ready} onClick={() => void submit()} className="btn btn-lg w-full bg-tone-critical text-white hover:opacity-90 disabled:opacity-50">
        {sending && onSend && <LoaderCircle className="w-4 h-4 animate-spin" />}
        {t('Envoyer le formulaire de résolution')}
      </button>
      <p className="text-2xs text-ink-mute text-center">{t('Vous pouvez aussi remettre ce formulaire au représentant ou envoyer un avis écrit à l’adresse ci-dessus.')}</p>
    </section>
  )
}

function Done({ q, email }: { q: QuoteRecord; email: string }) {
  const at = formatSignedAt(q.cancellation!.at, locale())
  return (
    <section className="rounded-2xl bg-white shadow-card p-6 md:p-10 text-center">
      <span className="w-16 h-16 rounded-full bg-tone-good text-white mx-auto flex items-center justify-center">
        <Check className="w-8 h-8" />
      </span>
      <h1 className="text-3xl font-semibold tracking-tight mt-5">{t('Votre contrat est résolu')}</h1>
      <p className="text-md text-ink-mute mt-2 max-w-lg mx-auto">
        {t('Nous avons reçu votre formulaire de résolution pour le contrat {no} le {date} à {time}. Aucuns frais ni pénalité ne s’appliquent.', { no: q.no, date: at.date, time: at.time })}
      </p>
      <ul className="mt-6 max-w-md mx-auto text-left space-y-2.5 text-sm text-ink-secondary">
        <li className="flex gap-2">
          <Mail className="w-4 h-4 mt-0.5 shrink-0 text-ink-mute" />
          {t('Une confirmation a été envoyée à {email}.', { email })}
        </li>
        <li className="flex gap-2">
          <Clock className="w-4 h-4 mt-0.5 shrink-0 text-ink-mute" />
          {t('Tout montant versé vous sera remboursé dans les 15 jours.')}
        </li>
      </ul>
    </section>
  )
}

/** With the backend: the request is recorded and confirmed by e-mail; the office handles the cancellation. */
function Requested({ q, at, email }: { q: QuoteRecord; at: string; email: string }) {
  const when = formatSignedAt(at, locale())
  return (
    <section className="rounded-2xl bg-white shadow-card p-6 md:p-10 text-center">
      <span className="w-16 h-16 rounded-full bg-tone-good text-white mx-auto flex items-center justify-center">
        <Check className="w-8 h-8" />
      </span>
      <h1 className="text-3xl font-semibold tracking-tight mt-5">{t('Demande de résolution reçue')}</h1>
      <p className="text-md text-ink-mute mt-2 max-w-lg mx-auto">
        {t('Nous avons reçu votre formulaire de résolution pour le contrat {no} le {date} à {time}. Aucuns frais ni pénalité ne s’appliquent.', { no: q.no, date: when.date, time: when.time })}
      </p>
      <ul className="mt-6 max-w-md mx-auto text-left space-y-2.5 text-sm text-ink-secondary">
        {email && (
          <li className="flex gap-2">
            <Mail className="w-4 h-4 mt-0.5 shrink-0 text-ink-mute" />
            {t('Une confirmation a été envoyée à {email}.', { email })}
          </li>
        )}
        <li className="flex gap-2">
          <Phone className="w-4 h-4 mt-0.5 shrink-0 text-ink-mute" />
          {t('Le bureau communiquera avec vous pour la suite.')}
        </li>
        <li className="flex gap-2">
          <Clock className="w-4 h-4 mt-0.5 shrink-0 text-ink-mute" />
          {t('Tout montant versé vous sera remboursé dans les 15 jours.')}
        </li>
      </ul>
    </section>
  )
}

function Closed({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-white shadow-card p-6 md:p-10 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="text-md text-ink-mute mt-2 max-w-lg mx-auto">{children}</p>
    </section>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="label-caps mb-2">{title}</legend>
      <div className="rounded-xl border border-hairline p-4">{children}</div>
    </fieldset>
  )
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className={cn('flex flex-col sm:flex-row sm:justify-between gap-0.5 sm:gap-3 py-1.5 text-sm')}>
      <span className="text-ink-mute">{k}</span>
      <span className="font-semibold sm:text-right">{v}</span>
    </div>
  )
}
