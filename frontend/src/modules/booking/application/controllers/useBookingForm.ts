import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { messages } from '../../../shared/content/fr';
import { tierLabels, referenceTierLabels } from '../../../shared/application/presentation/format';
import type { Booking, BookingInput, Options, Price, Quote } from '../../../shared/domain/model';
import { inventoryNote } from '../../../moving/domain/inventory/inventory';
import { type TollExtraLine } from '../../../moving/domain/tolls/toll-selection';
import { useApp } from '../../../shared/application/context';
import { errorMessage } from '../../../shared/application/error-message';
import { administrationQuoteForBooking, routes } from '../../../shared/navigation/config/routes';
import type { RentalKitItem } from '../../../shared/domain/model';
import { type BookingField, type BookingFieldErrors } from '../../domain/booking-validation';
import { blankDraft } from '../booking-draft';
import { useBookingDraft } from '../booking-draft-context';
import { buildBookingSubmission } from '../services/booking-submission';
import { distanceKmForEstimateRequest } from '../services/estimate-request-distance';
import type { AdministrativeQuoteSubmissionBuilder } from '../contracts/admin-quote-submission';
import {
  createBookingQuotePreview,
  quoteTierForDistance,
  type BookingQuoteConfig,
} from '../services/booking-quote-preview';
import {
  administrativeQuestionnaireAnswers,
  bookingFieldErrorsFromApiMessage,
  bookingNotesLengthError,
  canRecognizeBookingClient,
  changeOptionCount,
  clientBookingHistory,
  composeBookingNotes,
  findVehicleBookingConflict,
  isVehicleBookingConflictMessage,
  normalizedBookingRecognitionPhone,
  adjustBookingDraftToCatalogue,
  repriceTollLines,
  selectedBookingVehicle,
  validateBookingForm,
} from '../services/booking-form-policy';
import {
  administrativeBookingEditLocked,
  bookingDraftFromExisting,
  bookingEditAccessError,
  bookingEditStatusError,
  preserveExistingAdminQuoteDate,
} from '../services/booking-edit-policy';

const clientVehicleConflictToastKey = 'client-vehicle-booking-conflict';

export function useBookingForm({
  mode = 'booking',
  quoteConfig,
  quoteKind,
  onQuoteSaved,
  onQuoteStageUpdated,
  onAdministrativeBookingCreated,
  getRentalKit,
  getProvidedCrew,
  buildAdministrativeQuoteSubmission,
}: {
  mode?: 'booking' | 'admin-quote';
  quoteConfig?: BookingQuoteConfig;
  quoteKind?: Quote['kind'];
  onQuoteSaved?: (booking: Booking) => Promise<string | void> | string | void;
  onQuoteStageUpdated?: (
    booking: Booking,
    previousBooking: Booking,
  ) => void | Booking | Promise<void | Booking>;
  onAdministrativeBookingCreated?: () => void;
  getRentalKit?: () => RentalKitItem[];
  getProvidedCrew?: () => number;
  buildAdministrativeQuoteSubmission?: AdministrativeQuoteSubmissionBuilder;
} = {}) {
  const {
    catalogue,
    tollPoints,
    loading,
    error,
    reload,
    api,
    user,
    authLoading,
    showErrorToast,
    clearErrorToast,
  } = useApp();
  const { draft, setDraft } = useBookingDraft();
  const navigate = useNavigate();
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const editId = searchParams.get('modifier');
  const archiveId = searchParams.get('archive');
  const recordId = editId ?? archiveId;
  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [fieldErrors, setFieldErrors] = useState<BookingFieldErrors>({});
  const [editLoading, setEditLoading] = useState(Boolean(recordId));
  const [editError, setEditError] = useState('');
  const [archivedBooking, setArchivedBooking] = useState(Boolean(archiveId));
  const [tollLines, setTollLines] = useState<TollExtraLine[]>([]);
  const [price, setPrice] = useState<Price | null>(null),
    [estimating, setEstimating] = useState(false),
    [estimateError, setEstimateError] = useState(''),
    [submitError, setSubmitError] = useState(''),
    [submitting, setSubmitting] = useState(false),
    [done, setDone] = useState<Booking | null>(null),
    [clientRecognition, setClientRecognition] = useState<{
      phone: string;
      name: string;
      bookingCount: number;
    } | null>(null),
    [recognizingClient, setRecognizingClient] = useState(false);
  const submitLock = useRef(false);
  const bookingLookup = useRef<Promise<Booking[]> | null>(null);
  const vehicleConflictToastKeyRef = useRef<string | null>(null);
  const lookupPhone = useRef('');
  const autofilledName = useRef<{ phone: string; name: string } | null>(null);
  const adminQuoteInitialized = useRef(false);
  const pricingSettings = editingBooking?.pricingSettings ?? catalogue?.settings;
  const tiers = tierLabels(pricingSettings?.distanceBounds);
  const bounds = pricingSettings?.distanceBounds ?? [15, 25, 35];
  const distance = draft.distanceKmOverride ?? draft.route?.distanceKm;
  const quoteTier = quoteTierForDistance(distance, bounds);
  const catalogueVehicle = catalogue?.vehicles.find((v) => v.id === draft.vehicleId);
  const selected = selectedBookingVehicle(catalogueVehicle, editingBooking);
  const administrativeQuote = mode === 'admin-quote' && user?.role === 'admin';
  useEffect(() => {
    if (!recordId) {
      setEditingBooking(null);
      setArchivedBooking(false);
      setEditLoading(false);
      setEditError('');
      return;
    }
    const accessError = bookingEditAccessError(user, administrativeQuote, authLoading);
    if (accessError) {
      setEditError(accessError);
      setEditLoading(false);
      return;
    }
    if (!user) return;
    let active = true;
    setEditLoading(true);
    setArchivedBooking(Boolean(archiveId));
    setEditError('');
    const bookingRequest = archiveId
      ? api.trashedBookings().then((items) => {
          const booking = items.find(({ booking: item }) => item.id === archiveId)?.booking;
          if (!booking)
            throw new Error('Cette réservation n’est plus disponible dans la corbeille.');
          return booking;
        })
      : api.booking(recordId);
    void bookingRequest
      .then(async (booking) => {
        const statusError = bookingEditStatusError(booking, administrativeQuote);
        if (statusError) throw new Error(statusError);
        const route = await api.route(booking.from, booking.to);
        if (!active) return;
        setDraft(bookingDraftFromExisting(booking, route, administrativeQuote));
        setEditingBooking(booking);
      })
      .catch((cause: unknown) => {
        if (active) setEditError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setEditLoading(false);
      });
    return () => {
      active = false;
    };
  }, [administrativeQuote, api, archiveId, authLoading, recordId, setDraft, user]);
  useEffect(() => {
    if (!administrativeQuote || !editingBooking?.date) return;
    setDraft((current) => preserveExistingAdminQuoteDate(current, editingBooking));
  }, [
    administrativeQuote,
    editingBooking,
    editingBooking?.date,
    editingBooking?.month,
    editingBooking?.timeSlot,
    draft.date,
    draft.noDate,
    setDraft,
  ]);
  useEffect(() => {
    setTollLines((current) => repriceTollLines(current, tollPoints, draft.vehicleId));
  }, [draft.vehicleId, tollPoints]);
  useEffect(() => {
    if (!administrativeQuote || recordId || adminQuoteInitialized.current) return;
    adminQuoteInitialized.current = true;
    setDraft(blankDraft(catalogue ?? undefined));
  }, [administrativeQuote, catalogue, recordId, setDraft]);
  useEffect(() => {
    if (location.hash === '#reserver' && !loading)
      document.getElementById('reserver')?.scrollIntoView({ behavior: 'smooth' });
  }, [location, loading]);
  useEffect(() => {
    setPrice(null);
    setEstimateError('');
    if (!draft.route) {
      setEstimating(false);
      return;
    }
    const routeExpiresAt = Date.parse(draft.route.expiresAt);
    if (!Number.isFinite(routeExpiresAt) || routeExpiresAt <= Date.now() + 30_000) {
      const staleRouteId = draft.route.id;
      let active = true;
      setEstimating(true);
      void api
        .route(draft.route.from, draft.route.to)
        .then((freshRoute) => {
          if (!active) return;
          setDraft((current) =>
            current.route?.id === staleRouteId ? { ...current, route: freshRoute } : current,
          );
        })
        .catch((cause: unknown) => {
          if (active) setEstimateError(errorMessage(cause));
        })
        .finally(() => {
          if (active) setEstimating(false);
        });
      return () => {
        active = false;
      };
    }
    const controller = new AbortController();
    setEstimating(true);
    api
      .estimate(
        draft.vehicleId,
        draft.route.id,
        draft.options,
        controller.signal,
        {
          fromFloor: draft.inventory.fromFloor,
          toFloor: draft.inventory.toFloor,
          fromLift: draft.inventory.fromLift,
          toLift: draft.inventory.toLift,
        },
        administrativeQuote ? (quoteConfig?.trips ?? 1) : draft.estimatedTrips,
        distanceKmForEstimateRequest(
          draft.distanceKmOverride,
          draft.route.distanceKm,
          administrativeQuote,
        ),
        draft.noDate || !draft.date ? null : draft.date,
        administrativeQuote,
      )
      .then(setPrice)
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        if (
          e instanceof Error &&
          e.message === messages.recalculAutomatiqueTrajetExpire &&
          draft.route
        ) {
          const expiredRouteId = draft.route.id;
          void api
            .route(draft.route.from, draft.route.to)
            .then((freshRoute) => {
              if (controller.signal.aborted) return;
              setDraft((current) =>
                current.route?.id === expiredRouteId ? { ...current, route: freshRoute } : current,
              );
            })
            .catch((routeError: unknown) => {
              if (!controller.signal.aborted) setEstimateError(errorMessage(routeError));
            });
          return;
        }
        setEstimateError(errorMessage(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setEstimating(false);
      });
    return () => controller.abort();
  }, [
    api,
    administrativeQuote,
    draft.inventory.fromFloor,
    draft.inventory.toFloor,
    draft.inventory.fromLift,
    draft.inventory.toLift,
    draft.route,
    draft.distanceKmOverride,
    draft.date,
    draft.noDate,
    draft.vehicleId,
    draft.options,
    quoteConfig?.trips,
    draft.estimatedTrips,
    setDraft,
  ]);
  useEffect(() => {
    if (!catalogue) return;
    setDraft((current) =>
      adjustBookingDraftToCatalogue(current, catalogue, {
        mode,
        editingVehicleId: editingBooking?.vehicle.id,
      }),
    );
  }, [catalogue, editingBooking, mode, setDraft]);
  useEffect(() => {
    if (administrativeQuote || user?.role !== 'client') return;
    clearErrorToast(clientVehicleConflictToastKey);
    if (!draft.vehicleId || !draft.date || !draft.timeSlot) return;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      void api
        .checkClientVehicleSlotAvailability(
          {
            vehicleId: draft.vehicleId,
            date: draft.date,
            timeSlot: draft.timeSlot,
            ...(editingBooking ? { bookingId: editingBooking.id } : {}),
          },
          controller.signal,
        )
        .then((availability) => {
          if (controller.signal.aborted || availability.available) return;
          showErrorToast(
            availability.message ??
              'Ce véhicule est déjà réservé sur cette heure. Choisissez un autre véhicule ou un autre horaire.',
            { persistent: true, toastKey: clientVehicleConflictToastKey },
          );
        })
        .catch(() => {
          // Le contrôle serveur à l’enregistrement reste la sécurité finale.
        });
    }, 300);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [
    administrativeQuote,
    api,
    clearErrorToast,
    draft.date,
    draft.timeSlot,
    draft.vehicleId,
    editingBooking,
    showErrorToast,
    user?.role,
  ]);
  useEffect(() => {
    const phone = normalizedBookingRecognitionPhone(draft.customerPhone);
    lookupPhone.current = phone;
    setClientRecognition((current) => (current?.phone === phone ? current : null));
    if (autofilledName.current && autofilledName.current.phone !== phone) {
      const previousName = autofilledName.current.name;
      autofilledName.current = null;
      setDraft((current) =>
        current.customerName === previousName ? { ...current, customerName: '' } : current,
      );
    }
    if (!canRecognizeBookingClient(draft.customerPhone, Boolean(user))) {
      setRecognizingClient(false);
      return;
    }
    if (clientRecognition?.phone === phone) return;
    const timer = window.setTimeout(() => void recognizeClient(draft.customerPhone), 300);
    return () => window.clearTimeout(timer);
    // Le changement de nom n'a pas à relancer la recherche.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.customerPhone, user?.id]);
  async function recognizeClient(phone: string) {
    const normalizedPhone = normalizedBookingRecognitionPhone(phone);
    if (!canRecognizeBookingClient(phone, Boolean(user))) {
      setClientRecognition(null);
      return;
    }
    lookupPhone.current = normalizedPhone;
    setRecognizingClient(true);
    setClientRecognition(null);
    try {
      bookingLookup.current ??= api.bookings();
      const bookings = await bookingLookup.current;
      if (lookupPhone.current !== normalizedPhone) return;
      const recognition = clientBookingHistory(bookings, normalizedPhone);
      if (!recognition) return;
      setClientRecognition(recognition);
      setDraft((current) => {
        if (normalizedBookingRecognitionPhone(current.customerPhone) !== normalizedPhone)
          return current;
        autofilledName.current = { phone: normalizedPhone, name: recognition.name };
        return current.customerName === recognition.name
          ? current
          : { ...current, customerName: recognition.name };
      });
    } catch {
      // La reconnaissance reste indicative et ne doit pas bloquer la réservation.
      bookingLookup.current = null;
    } finally {
      if (lookupPhone.current === normalizedPhone) setRecognizingClient(false);
    }
  }
  function validatePublicFields(scope: 'schedule' | 'contact' | 'all') {
    const errors = validateBookingForm({
      draft,
      scope,
      administrativeQuote,
      settings: catalogue?.settings,
      allowExistingSlot: Boolean(editingBooking && editingBooking.timeSlot === draft.timeSlot),
    });
    setFieldErrors(errors);
    return errors;
  }
  function clearFieldError(field: BookingField) {
    if (field === 'date' || field === 'timeSlot') clearErrorToast(clientVehicleConflictToastKey);
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }
  async function submit(
    e: React.FormEvent,
    quoteWorkSummary = '',
    workPlan: NonNullable<BookingInput['workPlan']> = [],
    inventorySnapshot?: BookingInput['inventorySnapshot'],
    quoteOptions?: Options,
    quoteExtraLines: Array<{ label: string; quantity: number; unitPrice: number }> = [],
    quoteKindOverride?: Quote['kind'],
    quoteStageCommitId?: string,
    quoteStageCommit = false,
    estimatedQuoteTrips?: number,
    quoteFormChanged = false,
    preserveSavedCustomLines = false,
    taxiCompanyApproachDistanceKm?: number | null,
  ) {
    e.preventDefault();
    const submissionQuoteConfig =
      administrativeQuote &&
      quoteConfig?.calcMode === 'auto' &&
      estimatedQuoteTrips != null &&
      estimatedQuoteTrips > 0
        ? { ...quoteConfig, trips: estimatedQuoteTrips }
        : quoteConfig;
    if (submitLock.current) return;
    const isQuoteStageCommit = administrativeQuote && quoteStageCommit && Boolean(editingBooking);
    const latestSavedQuote = editingBooking?.quotes.at(-1);
    const isValidQuoteStageCommit = Boolean(
      isQuoteStageCommit &&
      editingBooking &&
      editingBooking.status !== 'cancelled' &&
      (latestSavedQuote
        ? latestSavedQuote.kind !== quoteKindOverride && latestSavedQuote.id === quoteStageCommitId
        : quoteKindOverride === 'final' &&
          editingBooking.status !== 'completed' &&
          !quoteStageCommitId),
    );
    if (
      administrativeQuote &&
      editingBooking &&
      administrativeBookingEditLocked(editingBooking) &&
      !isValidQuoteStageCommit
    ) {
      setSubmitError('Cette réservation est clôturée et ne peut plus être modifiée.');
      return;
    }
    setSubmitError('');
    if (Object.keys(validatePublicFields('all')).length > 0) return;
    if (!draft.route || (!price && !administrativeQuote)) {
      setSubmitError(messages.calculezLeTrajetPourObtenirUneEstimation);
      return;
    }
    const activeQuestions = catalogue?.settings.questionnaire ?? [];
    if (!user) {
      navigate(`${routes.login}?retour=reservation`);
      return;
    }
    const bookingNotes = composeBookingNotes({
      inventoryNote: !inventorySnapshot && !editingBooking ? inventoryNote(draft.inventory) : '',
      administrativeQuote,
      fromNote: draft.fromNote,
      toNote: draft.toNote,
      workSummary: quoteWorkSummary,
      notes: draft.notes,
    });
    const notesError = bookingNotesLengthError(bookingNotes, administrativeQuote);
    if (notesError) {
      setSubmitError(notesError);
      return;
    }
    submitLock.current = true;
    setSubmitting(true);
    try {
      const submissionRoute = preserveSavedCustomLines
        ? draft.route
        : Date.parse(draft.route.expiresAt) <= Date.now() + 30_000 ||
            !Number.isFinite(Date.parse(draft.route.expiresAt))
          ? await api.route(draft.route.from, draft.route.to)
          : draft.route;
      if (submissionRoute.id !== draft.route.id) {
        setDraft((current) =>
          current.route?.id === draft.route?.id ? { ...current, route: submissionRoute } : current,
        );
      }
      const submissionDraft = administrativeQuote
        ? preserveExistingAdminQuoteDate(draft, editingBooking)
        : draft;
      const input = buildBookingSubmission({
        draft: submissionDraft,
        existingBooking: administrativeQuote ? (editingBooking ?? undefined) : undefined,
        routeId: submissionRoute.id,
        administrativeQuote,
        quoteTrips: submissionQuoteConfig?.trips ?? 1,
        options: administrativeQuote ? quoteOptions : undefined,
        notes: bookingNotes,
        questionnaireAnswers: administrativeQuote
          ? administrativeQuestionnaireAnswers(activeQuestions, draft.questionnaireAnswers)
          : [],
        workPlan,
        inventorySnapshot,
      });
      const conflictHour = /^\d{2}:[0-5]\d$/.test(input.timeSlot)
        ? input.timeSlot.slice(0, 2)
        : input.timeSlot;
      const vehicleConflictToastKey = `admin-vehicle-conflict:${input.vehicleId}:${input.date ?? ''}:${conflictHour}`;
      const shouldCheckVehicleConflict =
        administrativeQuote &&
        user?.role === 'admin' &&
        (!editingBooking ||
          input.date !== editingBooking.date ||
          input.timeSlot !== editingBooking.timeSlot ||
          input.vehicleId !== editingBooking.vehicle.id);
      let vehicleConflictChecked = false;
      let vehicleConflict: Booking | null = null;
      if (shouldCheckVehicleConflict) {
        try {
          vehicleConflict = findVehicleBookingConflict(await api.bookings(), {
            vehicleId: input.vehicleId,
            date: input.date,
            timeSlot: input.timeSlot,
            exceptBookingId: editingBooking?.id,
          });
          vehicleConflictChecked = true;
        } catch {
          // Une indisponibilité de cette vérification ne bloque pas la réservation admin.
        }
      }
      const showVehicleConflictAlert = () => {
        if (!vehicleConflictChecked) return;
        if (!vehicleConflict) {
          if (vehicleConflictToastKeyRef.current)
            clearErrorToast(vehicleConflictToastKeyRef.current);
          vehicleConflictToastKeyRef.current = null;
          return;
        }
        if (
          vehicleConflictToastKeyRef.current &&
          vehicleConflictToastKeyRef.current !== vehicleConflictToastKey
        )
          clearErrorToast(vehicleConflictToastKeyRef.current);
        const dateLabel = input.date
          ? `${input.date.slice(8, 10)}/${input.date.slice(5, 7)}/${input.date.slice(0, 4)}`
          : '';
        showErrorToast(
          `Conflit de véhicule : ${vehicleConflict.vehicle.name} est déjà réservé le ${dateLabel} à ${vehicleConflict.timeSlot} (${vehicleConflict.reference}). La réservation a été enregistrée ; vérifiez le planning.`,
          { persistent: true, toastKey: vehicleConflictToastKey },
        );
        vehicleConflictToastKeyRef.current = vehicleConflictToastKey;
      };
      if (isQuoteStageCommit && editingBooking) {
        if (!buildAdministrativeQuoteSubmission)
          throw new Error('Le service de mise à jour du devis administratif est indisponible.');
        const nextKind = quoteKindOverride ?? quoteKind ?? 'provisional';
        const stageQuoteInput = buildAdministrativeQuoteSubmission({
          draft: submissionDraft,
          kind: nextKind,
          config: submissionQuoteConfig,
          catalogue: catalogue ?? null,
          fallbackVehicle: editingBooking.vehicle,
          tier: quoteTier,
          version: editingBooking.version,
          notes: bookingNotes,
          extraLines: quoteExtraLines,
          tollLines,
          options: preserveSavedCustomLines ? editingBooking.options : quoteOptions,
          getRentalKit,
          providedCrew: getProvidedCrew?.(),
          taxiCompanyApproachDistanceKm,
          preserveSavedCustomLines,
        });
        const updated =
          preserveSavedCustomLines && quoteStageCommitId
            ? await api.updateQuote(editingBooking.id, quoteStageCommitId, stageQuoteInput)
            : !quoteFormChanged && quoteStageCommitId
              ? await api.updateQuoteKind(
                  editingBooking.id,
                  quoteStageCommitId,
                  nextKind,
                  editingBooking.version,
                )
              : await api.updateQuoteStage(
                  editingBooking.id,
                  quoteStageCommitId ?? null,
                  input,
                  stageQuoteInput,
                );
        showVehicleConflictAlert();
        onAdministrativeBookingCreated?.();
        bookingLookup.current = null;
        setEditingBooking(updated);
        const latest = await onQuoteStageUpdated?.(updated, editingBooking);
        if (latest) setEditingBooking(latest);
        return;
      }
      const booking = editingBooking
        ? administrativeQuote
          ? preserveSavedCustomLines
            ? editingBooking
            : await api.updateAdminBooking(editingBooking.id, input, editingBooking.version)
          : await api.updateClientBooking(editingBooking.id, input, editingBooking.version)
        : await api.createBooking(input);
      if (administrativeQuote) showVehicleConflictAlert();
      if (administrativeQuote) onAdministrativeBookingCreated?.();
      bookingLookup.current = null;
      if (editingBooking && !administrativeQuote) {
        setDraft(blankDraft());
        navigate(routes.account);
        return;
      }
      if (administrativeQuote) {
        try {
          if (!buildAdministrativeQuoteSubmission)
            throw new Error('Le service de création du devis administratif est indisponible.');
          const quoteInput = buildAdministrativeQuoteSubmission({
            draft: submissionDraft,
            kind: quoteKindOverride ?? quoteKind ?? 'provisional',
            config: submissionQuoteConfig,
            catalogue: catalogue ?? null,
            fallbackVehicle: booking.vehicle,
            tier: quoteTier,
            version: booking.version,
            notes: bookingNotes,
            extraLines: quoteExtraLines,
            tollLines,
            options: preserveSavedCustomLines ? editingBooking?.options : quoteOptions,
            getRentalKit,
            providedCrew: getProvidedCrew?.(),
            taxiCompanyApproachDistanceKm,
            preserveSavedCustomLines,
          });
          const savedQuoteBooking =
            preserveSavedCustomLines && editingBooking?.quotes.at(-1)
              ? await api.updateQuote(
                  editingBooking.id,
                  editingBooking.quotes.at(-1)!.id,
                  quoteInput,
                )
              : await api.quote(booking.id, quoteInput);
          let successMessage: string | void;
          try {
            successMessage = await onQuoteSaved?.(savedQuoteBooking);
          } catch {
            successMessage = undefined;
          }
          setDraft(blankDraft());
          navigate(`${routes.administrationBookings}?q=${encodeURIComponent(booking.reference)}`, {
            state: {
              successMessage: successMessage ?? `Devis ${booking.reference} enregistré.`,
            },
          });
        } catch (reason) {
          navigate(administrationQuoteForBooking(booking.id), {
            state: {
              initialTollLines: tollLines,
              quoteError: `${editingBooking ? 'Réservation mise à jour' : 'Réservation créée'}, mais le devis n’a pas été enregistré : ${errorMessage(reason)}`,
            },
          });
        }
        return;
      }
      setDraft(blankDraft());
      setDone(booking);
      document.getElementById('reserver')?.scrollIntoView({ behavior: 'smooth' });
    } catch (e) {
      const message = errorMessage(e);
      if (!administrativeQuote && isVehicleBookingConflictMessage(message)) {
        showErrorToast(message, {
          persistent: true,
          toastKey: clientVehicleConflictToastKey,
        });
      } else {
        showErrorToast(message);
      }
      if (administrativeQuote) {
        setSubmitError(message);
      } else {
        const fieldErrors = bookingFieldErrorsFromApiMessage(message);
        if (fieldErrors) setFieldErrors((current) => ({ ...current, ...fieldErrors }));
        else setSubmitError(message);
      }
    } finally {
      setSubmitting(false);
      submitLock.current = false;
    }
  }
  function option(key: keyof Options, delta: number) {
    setDraft((draft) => ({
      ...draft,
      options: changeOptionCount(draft.options, key, delta, pricingSettings?.maxOptions ?? 0),
    }));
  }
  const extras: [keyof Options, string, string][] = [
    ['labour', messages.manUvres, messages.chargementEtDechargement],
    ['desk', messages.montageDemontageDeBureau, messages.unMenuisierPourVosMeubles],
    ['wardrobe', messages.montageDemontageDArmoire, messages.demontageEtRemontageSurPlace],
    ['bed', messages.montageDemontageDeLit, messages.litDeuxPlaces],
  ];
  const quotePreviewPrice = createBookingQuotePreview({
    price,
    config: quoteConfig,
    tier: quoteTier,
    tierLabel: referenceTierLabels(bounds)[quoteTier],
    trips: quoteConfig?.trips ?? 1,
    selected,
    hasRoute: Boolean(draft.route),
  });
  return {
    catalogue,
    loading,
    error,
    reload,
    user,
    draft,
    setDraft,
    price: quotePreviewPrice,
    estimating,
    estimateError,
    submitError,
    submitting,
    fieldErrors,
    validateSchedule: () => Object.keys(validatePublicFields('schedule')).length === 0,
    clearFieldError,
    done,
    setDone,
    tiers,
    selected,
    submit,
    option,
    extras,
    administrativeQuote,
    tollLines,
    setTollLines,
    clientRecognition,
    recognizingClient,
    editingBooking,
    setEditingBooking,
    archivedBooking,
    editLoading,
    editError,
    recognizeClient,
  };
}
