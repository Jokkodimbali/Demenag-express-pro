import { Warehouse } from 'lucide-react';
import { money } from '../../../shared/application/presentation/format';
import { whatsappNumber } from '../../../shared/messaging/application/services/whatsapp';
import { uiText } from '../../../shared/content/reference-ui-text';
import type { useAdminCreateQuoteModel } from '../application/controllers/useAdminCreateQuoteModel';
import type { Catalogue, Vehicle } from '../../../shared/domain/model';
import { visibleUiText } from '../../../shared/content/visible-ui-text';
import { useApp } from '../../../shared/application/context';
import { adminQuoteVehicleText as quoteText } from '../content/admin-quote-vehicle';
import { AdminQuoteCalculationDetails } from './AdminQuoteCalculationDetails';

type Model = ReturnType<typeof useAdminCreateQuoteModel>;

export function AdminCreateQuoteAside({
  model,
  publicRequest,
  catalogue,
  selected,
}: {
  model: Model;
  publicRequest: boolean;
  catalogue: Catalogue;
  selected: Vehicle;
}) {
  const { showSuccessToast, showErrorToast } = useApp();
  const {
    displayBusinessPhone,
    quoteKind,
    draft,
    quoteDate,
    effectiveDistance,
    previewLines,
    quoteConfig,
    previewDiscountLabel,
    previewDiscount,
    previewTotal,
    previewTier,
    tollLines,
    totalTolls,
    visibleInventoryText,
    estimateText,
    questionnaireText,
    editingBooking,
    setStageError,
    submitting,
    estimating,
    editingLocked,
    quoteStageChanged,
    savedQuote,
    quoteJournalRows,
    quoteJournalLoading,
    quoteJournalError,
    sendCurrentQuoteOnWhatsApp,
    reminderCanSend,
    reminderHref,
    bookingCommands,
    setReminderNotice,
    reminderWhen,
    reminderDays,
    reminderDisabledReason,
    reminderNotice,
    canSendQuoteWhatsApp,
    stageError,
    pdfError,
    estimateError,
    submitError,
    editLoading,
    editError,
    editingReservation,
    downloadCurrentQuote,
  } = model;
  const usesLiveClientEstimate = publicRequest && !editingReservation;
  const publicPrice = usesLiveClientEstimate ? model.state.price : null;
  const displayedLines = usesLiveClientEstimate ? (publicPrice?.lines ?? []) : previewLines;
  const displayedDiscount = usesLiveClientEstimate ? (publicPrice?.discount ?? 0) : previewDiscount;
  const displayedDiscountLabel = usesLiveClientEstimate
    ? (publicPrice?.discountLabel ?? '')
    : previewDiscountLabel;
  const displayedTotal = usesLiveClientEstimate ? (publicPrice?.total ?? null) : previewTotal;
  const displayedTrips = publicRequest
    ? (publicPrice?.trips ?? model.effectiveQuoteTrips)
    : quoteConfig.trips;
  return (
    <aside className="admin-quote-aside">
      <div className="admin-quote-step-heading" data-step="6">
        <span className="admin-quote-step-number">{visibleUiText.text114}</span>
        <span>{quoteText.stepReview}</span>
        <i aria-hidden="true" />
      </div>
      <div className="admin-quote-paper" aria-label={uiText['apercuDuDevisEnDirect']}>
        <header>
          <div className="admin-quote-brand">
            <img src="/assets/logo-dark.png?v=20261214" alt="" />
            <div>
              <strong>{uiText['demenagEXPRESSPROMTH']}</strong>
              <span>
                {uiText['dakar']}
                {displayBusinessPhone}
              </span>
            </div>
          </div>
          <div className="admin-quote-paper-title">
            <strong>{quoteKind === 'final' ? 'DEVIS FINAL' : 'DEVIS PROVISOIRE'}</strong>
            <span>{editingReservation ? uiText['brouillon'] : 'Nouvelle réservation'}</span>
          </div>
        </header>
        <div className="admin-quote-stripe">
          <i />
          <i />
          <i />
        </div>
        <div className="admin-quote-paper-meta">
          <div>
            <small>{uiText['client']}</small>
            <strong>{draft.customerName || '—'}</strong>
            <span>{draft.customerPhone}</span>
          </div>
          <div>
            <small>{uiText['datePREVUE']}</small>
            <strong>
              {quoteDate}
              {draft.timeSlot ? ` · ${draft.timeSlot}` : ''}
            </strong>
            <span>{selected.name}</span>
          </div>
          <div className="admin-quote-route">
            <small>{uiText['trajet']}</small>
            <strong>
              {draft.fromAddress || '—'} → {draft.toAddress || '—'}
            </strong>
            <span>
              {draft.route ? `${effectiveDistance} km (itinéraire calculé)` : 'Distance à relever'}
            </span>
          </div>
        </div>
        <div className="admin-quote-paper-lines">
          <div className="admin-quote-paper-table-head">
            <span>{uiText['designation']}</span>
            <span>{uiText['montant']}</span>
          </div>
          {displayedLines.map((line, index) => (
            <div className="admin-quote-paper-line" key={`${line.label}-${index}`}>
              <div>
                <span>{line.label}</span>
                <small>
                  {/^(?:Man[œo]uvre)/iu.test(line.label)
                    ? `${line.quantity} manœuvre${line.quantity > 1 ? 's' : ''}`
                    : !Number.isInteger(line.unitPrice)
                      ? `${line.quantity} unités · tarif regroupé`
                      : `${line.quantity} × ${money(line.unitPrice)}`}
                </small>
              </div>
              <strong>{money(line.total)}</strong>
            </div>
          ))}
          {!displayedLines.length && (
            <div className="admin-quote-paper-line">
              <span>{uiText['transportTrajetADefinir']}</span>
              <strong>—</strong>
            </div>
          )}
          {displayedDiscount > 0 && (
            <div className="admin-quote-paper-line">
              <span>{displayedDiscountLabel}</span>
              <strong>− {money(displayedDiscount)}</strong>
            </div>
          )}
          <div className="admin-quote-paper-total">
            <strong>{quoteKind === 'final' ? 'TOTAL' : 'TOTAL ESTIMÉ'}</strong>
            <strong>
              {displayedTotal === null
                ? previewTier === 3
                  ? 'Sur devis'
                  : 'À calculer'
                : money(displayedTotal)}
            </strong>
          </div>
        </div>
        {tollLines.length > 0 && (
          <div className="admin-quote-paper-tolls">
            <div className="admin-quote-paper-tolls-head">
              <span className="admin-quote-paper-tolls-icon">
                <Warehouse size={16} strokeWidth={2.2} />
              </span>
              <span>
                <strong>{uiText['peagesALACHARGEDUCLIENT']}</strong>
                <small>
                  {tollLines.length} {uiText['peage']}
                  {tollLines.length > 1 ? 's' : ''} {uiText['aReglerSurPlaceParLeClient']}
                </small>
              </span>
              <b>{uiText['nonINCLUSDANSLETOTAL']}</b>
            </div>
            <div className="admin-quote-paper-tolls-grid">
              <span>{uiText['peage2']}</span>
              <span>{uiText['passages']}</span>
              <span>{uiText['prixUNIT']}</span>
              <span>{uiText['montant']}</span>
              {tollLines.map((line) => (
                <div className="admin-quote-paper-tolls-row" key={line.id}>
                  <span>
                    <strong>{line.label}</strong>
                    <small>{selected.name}</small>
                  </span>
                  <span>{line.quantity}</span>
                  <span>{money(line.unitPrice)}</span>
                  <strong>{money(line.quantity * line.unitPrice)}</strong>
                </div>
              ))}
            </div>
            <div className="admin-quote-paper-tolls-total">
              <span>{uiText['totalPeagesAReglerParLeClient']}</span>
              <strong>{money(totalTolls)}</strong>
            </div>
          </div>
        )}
        {(draft.fromNote ||
          draft.toNote ||
          visibleInventoryText ||
          estimateText ||
          questionnaireText ||
          draft.notes) && (
          <div className="admin-quote-paper-note">
            {[
              draft.fromNote.trim() ? `Repère départ : ${draft.fromNote.trim()}` : '',
              draft.toNote.trim() ? `Repère arrivée : ${draft.toNote.trim()}` : '',
              visibleInventoryText,
              estimateText,
              questionnaireText,
              draft.notes,
            ]
              .filter(Boolean)
              .join('\n')}
          </div>
        )}
        <p>
          {quoteKind === 'final'
            ? `Devis final établi sur la base du nombre réel de chargements et déchargements effectués (${displayedTrips}), au tarif de la tranche de distance appliquée.`
            : `Devis temporaire, calculé sur ${displayedTrips} ${displayedTrips > 1 ? 'chargements et déchargements estimés' : 'chargement et déchargement estimé'}. Le transport est facturé pour chaque opération complète de chargement et de déchargement. Le devis final, basé sur le nombre réel, sera envoyé par Demenag Express à la fin du déménagement.`}
        </p>
      </div>
      {!publicRequest && (
        <AdminQuoteCalculationDetails
          estimate={model.movingEstimate}
          inventoryCount={model.inventoryCount}
          vehicle={selected}
          trips={quoteConfig.trips}
          total={previewTotal}
          lineCount={previewLines.length}
          discount={previewDiscount}
          hasTolls={totalTolls > 0}
          manual={quoteConfig.calcMode === 'manual'}
          settings={catalogue.settings}
        />
      )}
      {!publicRequest && (
        <section className="admin-quote-stage" aria-label={uiText['etapeActuelleDuDevis']}>
          <span className="admin-quote-stage-label">
            {visibleUiText.text115}
            {quoteKind === 'final' ? 'FINAL' : 'PROVISOIRE'}
          </span>
          {quoteKind === 'final' && (
            <span className="admin-quote-stage-instruction">
              {uiText['indiquezLeNombreReelDAllersRetoursPuisEnregistrez']}
            </span>
          )}
          {quoteKind === 'final' && (
            <div className={`admin-quote-journal${quoteJournalRows.length ? ' posted' : ''}`}>
              <strong>
                {quoteJournalLoading
                  ? 'VÉRIFICATION DU JOURNAL'
                  : quoteJournalError
                    ? 'JOURNAL INDISPONIBLE'
                    : quoteJournalRows.length
                      ? 'COMPTABILISÉ DANS LE JOURNAL'
                      : 'PAS ENCORE COMPTABILISÉ'}
              </strong>
              {quoteJournalRows.map((row, index) => (
                <div className="admin-quote-journal-row" key={`${row.label}-${index}`}>
                  <span>{row.label}</span>
                  <b className={row.type}>{row.amount}</b>
                </div>
              ))}
              <small>
                {quoteJournalLoading
                  ? 'Chargement des écritures du devis final…'
                  : quoteJournalError
                    ? 'Impossible de vérifier les écritures. Consultez le journal comptable.'
                    : quoteJournalRows.length
                      ? 'Chaque « Enregistrer » met à jour ces écritures, sans doublon.'
                      : 'Revenu, manœuvres et menuisier seront ajoutés au journal à l’enregistrement.'}
              </small>
            </div>
          )}
          <div className="admin-quote-stage-actions">
            <button
              type="button"
              className="admin-quote-action-whatsapp"
              disabled={
                submitting || quoteStageChanged || (editingLocked && savedQuote?.kind !== 'final')
              }
              onClick={sendCurrentQuoteOnWhatsApp}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
              </svg>
              {uiText['envoyerLeDevis']}
              {quoteKind === 'final' ? 'final' : 'provisoire'} {uiText['surWhatsApp']}
            </button>
            {reminderCanSend && editingBooking ? (
              <a
                className="admin-quote-reminder"
                href={reminderHref}
                target="_blank"
                rel="noopener noreferrer"
                title={`Message : rendez-vous ${reminderWhen}`}
                onClick={() => {
                  setReminderNotice('');
                  void bookingCommands
                    .recordReminder(editingBooking.id)
                    .then(() => {
                      const message = `Rappel WhatsApp enregistré pour ${draft.customerName || 'client'} (${reminderWhen}).`;
                      setReminderNotice(message);
                      showSuccessToast(message);
                    })
                    .catch((reason: unknown) => {
                      const message =
                        reason instanceof Error
                          ? reason.message
                          : 'Le rappel n’a pas pu être enregistré.';
                      setStageError(message);
                      showErrorToast(message);
                    });
                }}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
                {uiText['rappel']}{' '}
                {reminderDays === 0
                  ? 'aujourd’hui'
                  : reminderDays === 1
                    ? 'demain'
                    : `J-${reminderDays}`}
              </a>
            ) : (
              <span
                className="admin-quote-reminder admin-quote-reminder--disabled"
                title={reminderDisabledReason}
                aria-disabled="true"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
                {visibleUiText.text9}
              </span>
            )}
          </div>
          {!reminderCanSend && (
            <span className="admin-quote-reminder-help">
              {uiText['rappelIndisponible']}
              {reminderDisabledReason}.
            </span>
          )}
          {reminderNotice && (
            <span className="admin-quote-reminder-notice" role="status">
              {reminderNotice}
            </span>
          )}
          <span className="admin-quote-recipient">
            {uiText['destinataire']}{' '}
            <strong>
              {canSendQuoteWhatsApp
                ? `+${whatsappNumber(draft.customerPhone, catalogue?.settings.whatsappCountryCode ?? '221')}`
                : 'aucun numéro'}
            </strong>
          </span>
          {stageError && (
            <span className="admin-quote-stage-error" role="alert">
              {stageError}
            </span>
          )}
          {pdfError && (
            <span className="admin-quote-stage-error" role="alert">
              {pdfError}
            </span>
          )}
        </section>
      )}
      {estimateError && (
        <p className="alert error" role="alert">
          {estimateError}
        </p>
      )}
      {submitError && (
        <p className="alert error" role="alert">
          {submitError}
        </p>
      )}
      {publicRequest && (
        <button
          className="button primary admin-quote-submit reference-request-submit"
          disabled={
            submitting ||
            estimating ||
            editLoading ||
            Boolean(editError) ||
            editingLocked ||
            (!editingReservation && catalogue.settings.bookingsEnabled === false)
          }
        >
          {submitting
            ? 'Envoi…'
            : editingReservation
              ? 'Envoyer les modifications'
              : 'Envoyer ma demande'}
        </button>
      )}
      {!publicRequest && (
        <button
          type="button"
          className="admin-quote-action-pdf"
          onClick={() => void downloadCurrentQuote()}
        >
          {`Télécharger le PDF ${quoteKind === 'final' ? 'final' : 'provisoire'}`}
        </button>
      )}
    </aside>
  );
}
