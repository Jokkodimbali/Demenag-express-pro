import {
  isAvailableBookingSlot,
  transition,
  validateDate,
} from '../../../domain/moving/booking.js';
import { AppError, requireValue } from '../../../domain/shared/errors.js';
import { messages } from '../../../domain/shared/messages/fr.js';
import type {
  Booking,
  BookingInput,
  BookingStatus,
  Options,
  Point,
  QuoteInput,
  User,
  WorkAccess,
  WorkPlanReview,
  WorkPlanCompliance,
} from '../../../domain/shared/model.js';
import {
  canReadBooking,
  isAssignedToBooking,
  requireActiveUser,
  requireAdministrator,
  requireNotDriver,
} from '../../../domain/security/access-policy.js';
import { calculatePrice } from '../../../domain/pricing/pricing.js';
import { fallbackWorkPlan } from './fallback-work-plan.js';
import type {
  BookingRepository,
  AccountingRepository,
  CatalogueRepository,
  Clock,
  DriverRepository,
  IdGenerator,
  NotificationPublisher,
  RouteTicketCodec,
  RoutingProvider,
} from '../../ports/index.js';
import type { MovingUseCases } from '../../ports/use-cases.js';
import { createQuote, updateQuoteKind } from './moving-quote.js';
import { buildAdminRequestUpdate } from './moving-admin-request.js';
import { addressChangeForUpdate } from './moving-address-change.js';
import { createRouteTicket } from './moving-routing.js';
import { normalizePhone } from '../identity/auth.js';
import { movingPriceInput } from './moving-price-input.js';
import { repriceProvisionalQuote } from './reprice-provisional-quote.js';
import { sameAppointmentHour } from '../../../../../shared/appointment-time.js';
import {
  applyCurrentPricingSnapshot,
  capturePricingSnapshot as captureMovingPricingSnapshot,
} from './moving-pricing-snapshot.js';
import { notifyAssignedDriver as publishAssignedDriverNotification } from './moving-driver-notification.js';
import {
  deleteBooking,
  listTrashedBookings,
  purgeTrashedBooking,
  restoreTrashedBooking,
} from './moving-trash.js';

async function hasClientVehicleSlotConflict(
  bookings: BookingRepository,
  input: {
    vehicleId: string;
    date: string;
    timeSlot: string;
    exceptBookingId?: string;
  },
) {
  const listBookings = bookings.list;
  if (typeof listBookings !== 'function') return false;
  const sameVehicleBookings = await listBookings.call(bookings, undefined, input.vehicleId, false);
  return sameVehicleBookings.some(
    (booking) =>
      booking.id !== input.exceptBookingId &&
      booking.status !== 'cancelled' &&
      booking.date === input.date &&
      sameAppointmentHour(booking.timeSlot, input.timeSlot),
  );
}

function clientVehicleSlotConflictMessage(vehicleName: string, date: string, timeSlot: string) {
  const dateLabel = `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
  const hourLabel = timeSlot.slice(0, 2);
  return `Le véhicule ${vehicleName} est déjà réservé le ${dateLabel} sur la tranche de ${hourLabel} h. Vous pouvez envoyer votre demande ; l’équipe vérifiera la disponibilité et vous confirmera le rendez-vous.`;
}

async function requireClientVehicleSlotAvailable(
  bookings: BookingRepository,
  user: User,
  input: {
    vehicleId: string;
    vehicleName: string;
    date: string | null;
    timeSlot: string;
    exceptBookingId?: string;
  },
) {
  if (user.role !== 'client' || !input.date) return;
  if (
    !(await hasClientVehicleSlotConflict(bookings, {
      vehicleId: input.vehicleId,
      date: input.date,
      timeSlot: input.timeSlot,
      exceptBookingId: input.exceptBookingId,
    }))
  )
    return;

  throw new AppError(
    409,
    clientVehicleSlotConflictMessage(input.vehicleName, input.date, input.timeSlot),
  );
}

export class MovingService implements MovingUseCases {
  constructor(
    private bookings: BookingRepository,
    private catalogue: CatalogueRepository,
    private routeTickets: RouteTicketCodec,
    private routing: RoutingProvider,
    private drivers: DriverRepository,
    private clock: Clock,
    private ids: IdGenerator,
    private notifications?: NotificationPublisher,
    private accounting?: AccountingRepository,
  ) {}
  async route(from: Point, to: Point) {
    return createRouteTicket(this.routing, this.routeTickets, this.clock, from, to);
  }
  search(query: string) {
    return this.routing.search(query);
  }
  reverse(point: Point) {
    return this.routing.reverse(point);
  }
  async estimate(
    vehicleId: string,
    routeId: string,
    options: Options,
    workAccess?: WorkAccess,
    trips = 1,
    distanceKmOverride?: number,
    workDate?: string | null,
  ) {
    return (
      await movingPriceInput(
        this.catalogue,
        this.routeTickets,
        this.clock,
        vehicleId,
        routeId,
        options,
        workAccess,
        trips,
        distanceKmOverride,
        workDate,
      )
    ).estimate;
  }
  async checkClientVehicleSlot(
    user: User,
    input: { vehicleId: string; date: string; timeSlot: string; bookingId?: string },
  ) {
    requireActiveUser(user);
    requireValue(user.role === 'client', 'Cette vérification est réservée au client.');
    const existingBooking = input.bookingId ? await this.get(user, input.bookingId) : null;
    const catalogue = await this.catalogue.get();
    const vehicle = catalogue.vehicles.find((item) => item.id === input.vehicleId);
    if (!vehicle || vehicle.active === false) throw new AppError(409, messages.vehiculeInconnu);

    const conflict = await hasClientVehicleSlotConflict(this.bookings, {
      vehicleId: input.vehicleId,
      date: input.date,
      timeSlot: input.timeSlot,
      exceptBookingId: existingBooking?.id,
    });
    return conflict
      ? {
          available: false,
          message: clientVehicleSlotConflictMessage(vehicle.name, input.date, input.timeSlot),
        }
      : { available: true };
  }
  async clientVehicleAvailabilityCalendar(
    user: User,
    input: { vehicleId: string; fromDate: string; toDate: string; bookingId?: string },
  ) {
    requireActiveUser(user);
    requireValue(user.role === 'client', 'Cette vérification est réservée au client.');
    const existingBooking = input.bookingId ? await this.get(user, input.bookingId) : null;
    const catalogue = await this.catalogue.get();
    const vehicle = catalogue.vehicles.find((item) => item.id === input.vehicleId);
    if (!vehicle || vehicle.active === false) throw new AppError(409, messages.vehiculeInconnu);

    const from = Date.parse(`${input.fromDate}T00:00:00Z`);
    const to = Date.parse(`${input.toDate}T00:00:00Z`);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || to - from > 40 * 86400000)
      throw new AppError(400, 'La période demandée pour le calendrier est invalide.');

    const listBookings = this.bookings.list;
    if (typeof listBookings !== 'function') return { unavailableSlots: [] };
    const sameVehicleBookings = await listBookings.call(
      this.bookings,
      undefined,
      input.vehicleId,
      false,
    );
    const slots = catalogue.settings.enabledSlots.length
      ? catalogue.settings.enabledSlots.map(
          (slot) => `${String(slot.startHour).padStart(2, '0')}:00`,
        )
      : ['08:00'];
    const unavailableSlots: { date: string; timeSlot: string }[] = [];
    for (let day = from; day <= to; day += 86400000) {
      const date = new Date(day).toISOString().slice(0, 10);
      for (const timeSlot of slots) {
        if (
          sameVehicleBookings.some(
            (booking) =>
              booking.id !== existingBooking?.id &&
              booking.status !== 'cancelled' &&
              booking.date === date &&
              sameAppointmentHour(booking.timeSlot, timeSlot),
          )
        ) {
          unavailableSlots.push({ date, timeSlot });
        }
      }
    }
    return { unavailableSlots };
  }
  async create(user: User, input: BookingInput, onCreated?: () => void) {
    requireActiveUser(user);
    requireValue(
      user.role === 'client' || user.role === 'admin',
      'La création d’une réservation est réservée au client et à l’administration.',
    );
    const existingRequest = await this.bookings.findByRequestId?.(user.id, input.requestId);
    if (existingRequest) return existingRequest;
    const { route, vehicle, estimate, settings, vehiclePrices } = await movingPriceInput(
      this.catalogue,
      this.routeTickets,
      this.clock,
      input.vehicleId,
      input.routeId,
      input.options,
      input.workAccess,
      input.trips ?? 1,
      // Seule l’administration peut imposer une distance : elle change la tranche de prix.
      user.role === 'admin' ? (input.distanceKmOverride ?? undefined) : undefined,
      input.date,
    );
    if (user.role !== 'admin')
      requireValue(
        settings.bookingsEnabled !== false,
        messages.lesReservationsSontTemporairementFermees,
      );
    if (user.role === 'client') requireValue(Boolean(input.date), 'Choisissez une date.');
    if (input.date) {
      validateDate(input.date, this.clock.now(), settings, input.timeSlot);
      if (user.role === 'client')
        requireValue(
          isAvailableBookingSlot(input.timeSlot, settings),
          'Ce créneau n’est plus disponible. Choisissez un autre horaire.',
        );
    }
    const id = this.ids.next();
    const pricingSnapshot = await this.capturePricingSnapshot(vehiclePrices);
    const provisionalQuote =
      user.role === 'client'
        ? (() => {
            const quoteId = this.ids.next();
            return {
              id: quoteId,
              reference: `DV-${this.clock.now().getUTCFullYear()}-${quoteId.slice(0, 8).toUpperCase()}`,
              kind: 'provisional' as const,
              createdAt: this.clock.now().toISOString(),
              price: estimate,
              notes: input.notes,
              options: input.options,
            };
          })()
        : null;
    const created = await this.bookings.create(
      {
        id,
        reference: `DEM-${this.clock.now().getUTCFullYear()}-${id.slice(0, 8).toUpperCase()}`,
        userId: user.id,
        customerName: input.customerName,
        phone: normalizePhone(input.customerPhone),
        source: user.role === 'admin' ? (input.source ?? '') : '',
        vehicle,
        fromAddress: input.fromAddress,
        toAddress: input.toAddress,
        from: route.from,
        to: route.to,
        distanceKm: route.distanceKm,
        date: input.date,
        month: input.date
          ? input.date.slice(0, 7)
          : ((user.role === 'admin' ? input.month : undefined) ??
            this.clock.now().toISOString().slice(0, 7)),
        timeSlot: input.timeSlot,
        options: input.options,
        workAccess: input.workAccess,
        notes: input.notes,
        questionnaireAnswers: user.role === 'admin' ? (input.questionnaireAnswers ?? []) : [],
        inventorySnapshot: input.inventorySnapshot ?? undefined,
        workPlan:
          user.role === 'admin'
            ? (input.workPlan ?? []).map((step) => {
                const emptyReview: WorkPlanReview = {
                  status: 'pending',
                  reason: '',
                  checkedAt: null,
                  checkedBy: null,
                };
                return { ...step, review: emptyReview };
              })
            : [],
        pricingSettings: settings,
        pricingSnapshot,
        estimate,
        quotes: provisionalQuote ? [provisionalQuote] : [],
        status: 'pending',
        createdAt: this.clock.now().toISOString(),
        version: 1,
      },
      input.requestId,
    );
    onCreated?.();
    return created;
  }
  async updateClientRequest(user: User, id: string, input: BookingInput, version: number) {
    requireActiveUser(user);
    requireValue(user.role === 'client', 'Action réservée au client de la réservation.');
    const booking = await this.get(user, id);
    if (booking.version !== version)
      throw new AppError(409, messages.cetteReservationAChangeActualisezLaPage);
    requireValue(
      ['pending', 'confirmed', 'cancelled'].includes(booking.status) &&
        !booking.quotes.some((quote) => quote.kind === 'final'),
      'Cette réservation ne peut plus être modifiée.',
    );
    requireValue(
      !booking.driverId || input.vehicleId === booking.vehicle.id,
      'Le véhicule ne peut plus être changé après l’affectation d’un chauffeur.',
    );
    requireValue(Boolean(input.date), 'Choisissez une date.');
    const {
      route,
      vehicle: currentVehicle,
      settings,
      vehiclePrices,
    } = await movingPriceInput(
      this.catalogue,
      this.routeTickets,
      this.clock,
      input.vehicleId,
      input.routeId,
      input.options,
      input.workAccess,
      input.trips ?? 1,
      undefined,
      input.date,
    );
    if (input.date) validateDate(input.date, this.clock.now(), settings, input.timeSlot);
    if (
      input.date !== booking.date ||
      input.timeSlot !== booking.timeSlot ||
      input.vehicleId !== booking.vehicle.id
    )
      await requireClientVehicleSlotAvailable(this.bookings, user, {
        vehicleId: input.vehicleId,
        vehicleName: currentVehicle.name,
        date: input.date,
        timeSlot: input.timeSlot,
        exceptBookingId: booking.id,
      });
    if (input.timeSlot !== booking.timeSlot) {
      requireValue(
        isAvailableBookingSlot(input.timeSlot, settings),
        'Ce créneau n’est plus disponible. Choisissez un autre horaire.',
      );
    }
    const pricingSettings = booking.pricingSettings ?? settings;
    const pricingSnapshot =
      booking.pricingSnapshot ?? (await this.capturePricingSnapshot(vehiclePrices));
    const vehicle = {
      ...currentVehicle,
      prices: pricingSnapshot.vehiclePrices[input.vehicleId] ?? currentVehicle.prices,
    };
    // Une distance corrigée par l’administration reste valable tant que le trajet ne change pas.
    const sameRoute =
      String(route.from) === String(booking.from) && String(route.to) === String(booking.to);
    const distanceKm = sameRoute ? booking.distanceKm : route.distanceKm;
    const estimate = calculatePrice(
      vehicle,
      pricingSettings,
      distanceKm,
      input.options,
      input.trips ?? 1,
      null,
      0,
      [],
      input.workAccess ?? booking.workAccess,
      undefined,
      'fcfa',
      '',
      input.date,
    );
    const provisional = booking.quotes.filter((quote) => quote.kind === 'provisional').at(-1);
    const nextQuote = {
      id: provisional?.id ?? this.ids.next(),
      reference:
        provisional?.reference ??
        `DV-${this.clock.now().getUTCFullYear()}-${this.ids.next().slice(0, 8).toUpperCase()}`,
      kind: 'provisional' as const,
      createdAt: provisional?.createdAt ?? this.clock.now().toISOString(),
      price: estimate,
      notes: input.notes,
      options: input.options,
    };
    return this.bookings.update(
      {
        ...booking,
        status: booking.status === 'cancelled' ? 'pending' : booking.status,
        customerName: input.customerName,
        phone: normalizePhone(input.customerPhone),
        source: booking.source ?? '',
        vehicle,
        from: route.from,
        to: route.to,
        distanceKm,
        fromAddress: input.fromAddress,
        toAddress: input.toAddress,
        date: input.date || null,
        timeSlot: input.date ? input.timeSlot : '',
        options: input.options,
        workAccess: input.workAccess ?? booking.workAccess,
        notes: input.notes,
        pricingSettings,
        pricingSnapshot,
        estimate,
        quotes: [...booking.quotes.filter((quote) => quote.kind !== 'provisional'), nextQuote],
      },
      version,
    );
  }
  async updateAdminRequest(user: User, id: string, input: BookingInput, version: number) {
    requireAdministrator(user);
    const booking = await this.get(user, id);
    if (booking.version !== version)
      throw new AppError(409, messages.cetteReservationAChangeActualisezLaPage);
    requireValue(
      !['completed', 'cancelled'].includes(booking.status) &&
        !booking.quotes.some((quote) => quote.kind === 'final'),
      messages.cetteReservationEstCloturee,
    );
    const updated = await this.buildAdminRequestUpdate(booking, input);
    return this.bookings.update(updated, version);
  }
  private async buildAdminRequestUpdate(booking: Booking, input: BookingInput) {
    return buildAdminRequestUpdate(
      {
        catalogue: this.catalogue,
        routeTickets: this.routeTickets,
        clock: this.clock,
        capturePricingSnapshot: (vehiclePrices) => this.capturePricingSnapshot(vehiclePrices),
      },
      booking,
      input,
    );
  }
  async updateQuoteStage(
    user: User,
    id: string,
    quoteId: string | null,
    bookingInput: BookingInput,
    quoteInput: QuoteInput,
  ) {
    requireAdministrator(user);
    const booking = await this.get(user, id);
    if (booking.version !== quoteInput.version)
      throw new AppError(409, messages.cetteReservationAChangeActualisezLaPage);
    requireValue(booking.status !== 'cancelled', messages.cetteReservationEstCloturee);
    const latestQuote = booking.quotes.at(-1);
    if (quoteId) {
      requireValue(latestQuote?.id === quoteId, 'Seul le dernier devis peut changer d’étape.');
      requireValue(
        quoteInput.kind === 'provisional'
          ? latestQuote.kind === 'final' && booking.status === 'completed'
          : latestQuote.kind === 'provisional' && booking.status !== 'completed',
        'Le devis ne peut pas changer depuis cette étape.',
      );
    } else {
      requireValue(
        quoteInput.kind === 'final' && booking.status !== 'completed',
        'La réservation ne peut pas recevoir un devis final.',
      );
    }
    const updatedBooking = await this.buildAdminRequestUpdate(booking, bookingInput);
    return createQuote(
      {
        bookings: this.bookings,
        catalogue: this.catalogue,
        accounting: this.accounting,
        ids: this.ids,
        clock: this.clock,
        getBooking: (actor, bookingId) => this.get(actor, bookingId),
      },
      user,
      id,
      quoteInput,
      quoteId ?? undefined,
      updatedBooking,
    );
  }
  async list(user: User) {
    requireActiveUser(user);
    if (user.role === 'admin') return this.bookings.list();
    if (user.role === 'client') return this.bookings.list(user.id, undefined, false);
    const driver = await this.drivers.findByUserId(user.id);
    if (!driver?.active) throw new AppError(404, messages.profilChauffeurIntrouvable);
    const bookings = await this.bookings.list(undefined, undefined, false);
    return bookings.filter((booking) => isAssignedToBooking(booking, driver.id));
  }
  async get(user: User, id: string) {
    requireActiveUser(user);
    const booking = await this.bookings.find(id);
    if (!booking) throw new AppError(404, messages.reservationIntrouvable);
    if (user.role === 'driver') {
      if (!(await this.assignedDriver(user, booking)))
        throw new AppError(404, messages.reservationIntrouvable);
    } else if (!canReadBooking(user, booking.userId)) {
      throw new AppError(404, messages.reservationIntrouvable);
    }
    return booking;
  }
  async recordBookingReminder(user: User, id: string) {
    requireActiveUser(user);
    requireAdministrator(user);
    const booking = await this.get(user, id);
    requireValue(
      Boolean(booking.date) && !['completed', 'cancelled'].includes(booking.status),
      'Aucun rappel WhatsApp n’est disponible pour cette réservation.',
    );
    let whatsappPhone = booking.phone.replace(/\D/g, '');
    if (whatsappPhone.startsWith('00')) whatsappPhone = whatsappPhone.slice(2);
    if (whatsappPhone.length <= 9) whatsappPhone = `221${whatsappPhone.replace(/^0+/, '')}`;
    requireValue(
      whatsappPhone.length >= 10,
      'Le numéro du client ne permet pas de préparer un rappel WhatsApp.',
    );
    const now = this.clock.now();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar' }).format(now);
    const daysBefore = Math.round(
      (+new Date(`${booking.date}T12:00:00Z`) - +new Date(`${today}T12:00:00Z`)) / 86400000,
    );
    requireValue(daysBefore >= 0, 'La date de cette réservation est déjà passée.');
    return this.bookings.update(
      {
        ...booking,
        reminders: [...(booking.reminders ?? []), { at: now.toISOString(), daysBefore }],
      },
      booking.version,
    );
  }
  async status(user: User, id: string, next: BookingStatus, version: number) {
    requireActiveUser(user);
    requireNotDriver(user);
    const booking = await this.bookings.find(id);
    if (!booking) throw new AppError(404, messages.reservationIntrouvable);
    if (!canReadBooking(user, booking.userId))
      throw new AppError(404, messages.reservationIntrouvable);
    if (booking.version !== version)
      throw new AppError(409, messages.cetteReservationAChangeActualisezLaPage);
    requireValue(
      next !== 'in_progress',
      'Démarrez une course depuis les actions de la mission pour enregistrer son état.',
    );
    const hasFinalQuote = booking.quotes.some((quote) => quote.kind === 'final');
    if (hasFinalQuote && next !== 'completed')
      throw new AppError(409, 'Le devis final est créé. Cette réservation est verrouillée.');
    if (next === 'completed') {
      requireAdministrator(user);
      requireValue(hasFinalQuote, 'Créez le devis final avant de clôturer la réservation.');
      requireValue(
        booking.driverFinishedAt,
        'Attendez que le chauffeur signale la fin de ses courses.',
      );
      requireValue(
        (booking.trips?.length ?? 0) > 0 && booking.trips?.every((trip) => trip.finishedAt),
        'Toutes les courses doivent être terminées avant de clôturer la réservation.',
      );
    }
    transition(booking.status, next, user.role);
    const { settings } = await this.catalogue.get();
    if (user.role !== 'admin' && next === 'cancelled') {
      requireValue(booking.date, messages.dateInvalide);
      requireValue(settings.clientCancellation, messages.contactezLAdministrationPourAnnuler);
    }
    if (next === 'confirmed') {
      requireValue(
        booking.date,
        'Ajoutez une date de rendez-vous avant de confirmer la réservation.',
      );
      validateDate(
        booking.date,
        this.clock.now(),
        {
          ...settings,
          maxAdvanceDays: 730,
        },
        booking.timeSlot,
      );
    }
    const updated = await this.bookings.update({ ...booking, status: next }, version);
    if (user.role === 'admin' && next === 'confirmed' && booking.driverId) {
      const driver = await this.drivers.find(booking.driverId);
      if (driver?.userId)
        await this.notifications?.publish(
          {
            id: this.ids.next(),
            title: 'Nouvelle mission confirmée',
            message: `${updated.reference} est confirmée pour le ${updated.date} (${updated.timeSlot}). Consultez les détails dans votre espace chauffeur.`,
            createdAt: this.clock.now().toISOString(),
            bookingId: updated.id,
          },
          { userIds: [driver.userId] },
        );
    }
    if (user.role === 'admin' && next === 'completed' && booking.driverId) {
      const driver = await this.drivers.find(booking.driverId);
      if (driver?.userId)
        await this.notifications?.publish(
          {
            id: this.ids.next(),
            title: 'Réservation clôturée par l’administration',
            message: `${updated.reference} : l’administration a vérifié les courses et clôturé la réservation.`,
            createdAt: this.clock.now().toISOString(),
            bookingId: updated.id,
          },
          { userIds: [driver.userId] },
        );
    }
    return updated;
  }
  async startTrip(user: User, id: string, photos: string[]) {
    requireAdministrator(user);
    const booking = await this.bookings.find(id);
    if (!booking) throw new AppError(404, messages.reservationIntrouvable);
    requireValue(
      !booking.driverFinishedAt,
      'Vous avez déjà signalé la fin de vos courses à l’administration.',
    );
    requireValue(
      !booking.quotes.some((quote) => quote.kind === 'final'),
      'Le devis final est créé.',
    );
    requireValue(
      ['confirmed', 'in_progress'].includes(booking.status),
      'Cette réservation ne peut pas démarrer une course.',
    );
    const openTrip = booking.trips?.find((trip) => !trip.finishedAt);
    if (openTrip) {
      requireValue(
        !openTrip.loadingPhotos.length,
        'Une course est déjà en cours et ses preuves de chargement sont enregistrées.',
      );
      requireValue(photos.length > 0, 'Ajoutez au moins une photo du chargement.');
      await this.bookings.addTripLoadingPhotos(id, photos);
      const updated = await this.bookings.find(id);
      if (!updated) throw new AppError(404, messages.reservationIntrouvable);
      return updated;
    }
    if (booking.status === 'confirmed') {
      await this.bookings.update({ ...booking, status: 'in_progress' }, booking.version);
    }
    await this.bookings.startTrip(id, photos);
    const updated = await this.bookings.find(id);
    if (!updated) throw new AppError(404, messages.reservationIntrouvable);
    if (user.role === 'admin')
      await this.notifyAssignedDriver(
        updated,
        'Course démarrée par l’administration',
        `${updated.reference} : la course ${updated.trips?.at(-1)?.sequence ?? 1} est ouverte. Ajoutez les preuves de chargement depuis votre espace chauffeur.`,
      );
    return updated;
  }
  async finishTrip(user: User, id: string, photos: string[]) {
    requireAdministrator(user);
    const booking = await this.bookings.find(id);
    if (!booking) throw new AppError(404, messages.reservationIntrouvable);
    requireValue(
      !booking.driverFinishedAt,
      'Vous avez déjà signalé la fin de vos courses à l’administration.',
    );
    requireValue(
      booking.status === 'in_progress',
      'La mission doit être en cours pour terminer une course.',
    );
    await this.bookings.finishTrip(id, photos);
    const updated = await this.bookings.find(id);
    if (!updated) throw new AppError(404, messages.reservationIntrouvable);
    if (user.role === 'admin')
      await this.notifyAssignedDriver(
        updated,
        'Course terminée par l’administration',
        `${updated.reference} : la course ${updated.trips?.at(-1)?.sequence ?? 1} est terminée. Consultez la suite de la mission dans votre espace chauffeur.`,
      );
    return updated;
  }
  async finishDriverWork(user: User, id: string) {
    requireAdministrator(user);
    const booking = await this.bookings.find(id);
    if (!booking) throw new AppError(404, messages.reservationIntrouvable);
    requireValue(booking.status === 'in_progress', 'La mission doit être en cours.');
    requireValue(!booking.driverFinishedAt, 'La fin des courses a déjà été signalée.');
    requireValue(
      (booking.trips?.length ?? 0) > 0 && booking.trips?.every((trip) => trip.finishedAt),
      'Terminez chaque course avant de signaler la fin.',
    );
    const updated = await this.bookings.update(
      { ...booking, driverFinishedAt: this.clock.now().toISOString() },
      booking.version,
    );
    await this.notifications?.publish(
      {
        id: this.ids.next(),
        title:
          user.role === 'admin'
            ? 'Courses terminées par l’administration'
            : 'Courses terminées par le chauffeur',
        message: `${updated.reference} : ${user.role === 'admin' ? 'l’administration' : 'le chauffeur'} signale ${updated.trips?.length ?? 0} ${updated.trips?.length === 1 ? 'chargement et déchargement terminé' : 'chargements et déchargements terminés'}. Vérifiez le dossier, créez le devis final puis clôturez la réservation.`,
        createdAt: this.clock.now().toISOString(),
        bookingId: updated.id,
      },
      { roles: ['admin'] },
    );
    if (user.role === 'admin')
      await this.notifyAssignedDriver(
        updated,
        'Fin de mission signalée par l’administration',
        `${updated.reference} : l’administration a signalé la fin des courses.`,
      );
    return updated;
  }
  private async notifyAssignedDriver(booking: Booking, title: string, message: string) {
    return publishAssignedDriverNotification(
      this.drivers,
      this.notifications,
      this.ids,
      this.clock,
      booking,
      title,
      message,
    );
  }
  private async assignedDriver(user: User, booking: Booking) {
    const driver = await this.drivers.findByUserId(user.id);
    if (!driver?.active) return null;
    return isAssignedToBooking(booking, driver.id) ? driver : null;
  }
  async schedule(user: User, id: string, date: string | null, timeSlot: string, version: number) {
    requireActiveUser(user);
    const booking = await this.get(user, id);
    requireNotDriver(user);
    requireValue(
      user.role === 'admin' ||
        (user.role === 'client' && ['pending', 'confirmed'].includes(booking.status)),
      'Cette réservation ne peut plus être modifiée.',
    );
    if (booking.version !== version)
      throw new AppError(409, messages.cetteReservationAChangeActualisezLaPage);
    requireValue(
      !['completed', 'cancelled'].includes(booking.status) &&
        !booking.quotes.some((quote) => quote.kind === 'final'),
      'Le rendez-vous ne peut plus être modifié après la clôture ou la création du devis final.',
    );
    const { settings } = await this.catalogue.get();
    if (date) {
      validateDate(date, this.clock.now(), { ...settings, maxAdvanceDays: 730 }, timeSlot);
      if (user.role === 'client')
        requireValue(
          isAvailableBookingSlot(timeSlot, settings),
          'Ce créneau n’est plus disponible. Choisissez un autre horaire.',
        );
    }
    if (user.role === 'client' && (date !== booking.date || timeSlot !== booking.timeSlot))
      await requireClientVehicleSlotAvailable(this.bookings, user, {
        vehicleId: booking.vehicle.id,
        vehicleName: booking.vehicle.name,
        date,
        timeSlot,
        exceptBookingId: booking.id,
      });
    const workPlan = booking.workPlan ?? [];
    const firstTime = workPlan[0]?.time;
    const startMinutes = (value: string) => {
      const [hour, minute] = value.split(':').map(Number);
      return (hour ?? 0) * 60 + (minute ?? 0);
    };
    const timeFor = (minutes: number) => {
      const normalized = ((minutes % 1440) + 1440) % 1440;
      return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`;
    };
    const delta = date && firstTime ? startMinutes(timeSlot) - startMinutes(firstTime) : 0;
    return this.bookings.update(
      {
        ...booking,
        date,
        timeSlot: date ? timeSlot : '',
        workPlan: delta
          ? workPlan.map((step) => ({
              ...step,
              time: timeFor(startMinutes(step.time) + delta),
            }))
          : workPlan,
      },
      version,
    );
  }
  async updateNotes(user: User, id: string, notes: string, version: number) {
    requireActiveUser(user);
    const booking = await this.get(user, id);
    requireNotDriver(user);
    requireValue(
      user.role === 'admin' ||
        (user.role === 'client' && ['pending', 'confirmed'].includes(booking.status)),
      'Cette réservation ne peut plus être modifiée.',
    );
    if (booking.version !== version)
      throw new AppError(409, messages.cetteReservationAChangeActualisezLaPage);
    requireValue(
      !booking.quotes.some((quote) => quote.kind === 'final'),
      'Le devis final est créé. Cette réservation est verrouillée.',
    );
    requireValue(
      !['completed', 'cancelled'].includes(booking.status),
      messages.cetteReservationEstCloturee,
    );
    return this.bookings.update({ ...booking, notes: notes.trim() }, version);
  }
  async reviewWorkPlan(
    user: User,
    id: string,
    stepId: string,
    status: WorkPlanCompliance,
    reason: string,
    version: number,
    actualTime?: string,
    photo?: string,
    details?: Pick<WorkPlanReview, 'cause' | 'severity' | 'correctiveAction'>,
  ) {
    requireAdministrator(user);
    const booking = await this.bookings.find(id);
    if (!booking) throw new AppError(404, messages.reservationIntrouvable);
    if (booking.version !== version)
      throw new AppError(409, messages.cetteReservationAChangeActualisezLaPage);
    const plan = booking.workPlan?.length ? booking.workPlan : fallbackWorkPlan(booking);
    const step = plan.find((entry) => entry.id === stepId);
    if (!step) throw new AppError(404, 'Étape de planning introuvable.');
    const cleanReason = reason.trim();
    const review: WorkPlanReview = {
      status,
      reason: cleanReason,
      actualTime: actualTime ?? step.review.actualTime ?? '',
      photo: photo ?? step.review.photo ?? '',
      cause: details?.cause ?? step.review.cause ?? '',
      severity: details?.severity ?? step.review.severity ?? '',
      correctiveAction: details?.correctiveAction ?? step.review.correctiveAction ?? '',
      checkedAt: this.clock.now().toISOString(),
      checkedBy: user.name,
    };
    return this.bookings.update(
      {
        ...booking,
        workPlan: plan.map((entry) => (entry.id === stepId ? { ...entry, review } : entry)),
      },
      version,
    );
  }
  async updateRoute(user: User, id: string, from: Point, to: Point, version: number) {
    requireAdministrator(user);
    const booking = await this.get(user, id);
    if (booking.version !== version)
      throw new AppError(409, messages.cetteReservationAChangeActualisezLaPage);
    requireValue(
      !booking.quotes.some((quote) => quote.kind === 'final'),
      'Le trajet est verrouillé après la création du devis final.',
    );
    requireValue(
      !['completed', 'cancelled'].includes(booking.status),
      messages.cetteReservationEstCloturee,
    );
    const [catalogue, route, fromAddress, toAddress] = await Promise.all([
      this.catalogue.get(),
      this.routing.route(from, to),
      this.routing.reverse(from),
      this.routing.reverse(to),
    ]);
    const currentVehicle =
      catalogue.vehicles.find((item) => item.id === booking.vehicle.id) ?? booking.vehicle;
    const vehicle = {
      ...currentVehicle,
      prices: booking.pricingSnapshot?.vehiclePrices[booking.vehicle.id] ?? booking.vehicle.prices,
    };
    const pricingSettings = booking.pricingSettings ?? catalogue.settings;
    const estimate = calculatePrice(
      vehicle,
      pricingSettings,
      route.distanceKm,
      booking.options,
      1,
      null,
      0,
      [],
      booking.workAccess,
    );
    const crewAddressChange = addressChangeForUpdate(
      booking,
      fromAddress,
      toAddress,
      from,
      to,
      this.clock.now().toISOString(),
    );
    let quotes = booking.quotes;
    const latestQuote = quotes.at(-1);
    if (latestQuote?.kind === 'provisional') {
      let taxiCompanyApproachDistanceKm =
        latestQuote.pricingInput?.taxiCompanyApproachDistanceKm ?? null;
      const taxiApplied =
        latestQuote.pricingInput?.taxiFeeApplied ??
        (latestQuote.pricingInput?.taxiFeeAmount ?? 0) > 0;
      if (taxiApplied && latestQuote.billingMode !== 'driver-rental') {
        const businessLatitude = catalogue.settings.businessLatitude;
        const businessLongitude = catalogue.settings.businessLongitude;
        if (businessLatitude != null && businessLongitude != null) {
          const approachRoute = await this.routing.route(
            [businessLatitude, businessLongitude],
            from,
          );
          taxiCompanyApproachDistanceKm = approachRoute.distanceKm;
        } else {
          requireValue(
            latestQuote.pricingInput?.taxiCompanyApproachAmountOverride != null,
            'Renseignez la position des locaux pour recalculer le trajet taxi du devis.',
          );
        }
      }
      const repriced = repriceProvisionalQuote(
        booking,
        latestQuote,
        pricingSettings,
        route.distanceKm,
        catalogue.settings,
        taxiCompanyApproachDistanceKm,
      );
      quotes = quotes.map((quote) =>
        quote.id === latestQuote.id
          ? {
              ...quote,
              price: repriced.price,
              pricingInput: repriced.pricingInput,
            }
          : quote,
      );
    }
    return this.bookings.update(
      {
        ...booking,
        from,
        to,
        legacyCoordinatesMissing: false,
        fromAddress,
        toAddress,
        distanceKm: route.distanceKm,
        estimate,
        quotes,
        crewAddressChange,
      },
      version,
    );
  }
  async assignDriver(user: User, id: string, driverId: string | null, version: number) {
    requireAdministrator(user);
    const booking = await this.get(user, id);
    if (booking.version !== version)
      throw new AppError(409, messages.cetteReservationAChangeActualisezLaPage);
    requireValue(
      !booking.quotes.some((quote) => quote.kind === 'final'),
      'Le devis final est créé. Cette réservation est verrouillée.',
    );
    if (driverId) {
      const driver = await this.drivers.find(driverId);
      if (!driver || !driver.active) throw new AppError(400, messages.chauffeurIntrouvable);
    }
    const updated = await this.bookings.update({ ...booking, driverId }, version);
    if (driverId && booking.driverId !== driverId) {
      const driver = await this.drivers.find(driverId);
      if (driver?.userId)
        await this.notifications?.publish(
          {
            id: this.ids.next(),
            title: 'Mission attribuée',
            message: `Une réservation ${updated.reference} vous a été attribuée.`,
            createdAt: this.clock.now().toISOString(),
            bookingId: updated.id,
          },
          { userIds: [driver.userId] },
        );
    }
    return updated;
  }
  async updateCrew(
    user: User,
    id: string,
    input: {
      crew: NonNullable<Booking['crew']>;
      crewBriefs: NonNullable<Booking['crewBriefs']>;
      crewRefusedBy: NonNullable<Booking['crewRefusedBy']>;
      crewReplies: NonNullable<Booking['crewReplies']>;
      crewMessages: NonNullable<Booking['crewMessages']>;
      version: number;
    },
  ) {
    requireAdministrator(user);
    const booking = await this.get(user, id);
    if (booking.version !== input.version)
      throw new AppError(409, messages.cetteReservationAChangeActualisezLaPage);
    const roleIds = [...input.crew.chauffeur, ...input.crew.menuisier, ...input.crew.manoeuvre];
    if (new Set(roleIds).size !== roleIds.length)
      throw new AppError(
        400,
        'Un employé ne peut pas occuper plusieurs rôles sur la même mission.',
      );
    if (input.crew.chef && !roleIds.includes(input.crew.chef))
      throw new AppError(400, 'Le chef doit faire partie de l’équipe affectée.');
    const members = await Promise.all(roleIds.map((memberId) => this.drivers.find(memberId)));
    const expected = [
      ...input.crew.chauffeur.map((memberId) => [memberId, 'chauffeur'] as const),
      ...input.crew.menuisier.map((memberId) => [memberId, 'menuisier'] as const),
      ...input.crew.manoeuvre.map((memberId) => [memberId, 'manoeuvre'] as const),
    ];
    for (const [index, [, role]] of expected.entries()) {
      const member = members[index];
      if (!member || !member.active || (member.role ?? 'chauffeur') !== role)
        throw new AppError(
          400,
          'Un membre sélectionné est introuvable, inactif ou dans un autre rôle.',
        );
    }
    const lead = input.crew.chauffeur
      .map((memberId) => members[roleIds.indexOf(memberId)])
      .find((member) => member?.userId);
    return this.bookings.update(
      {
        ...booking,
        driverId: lead?.id ?? null,
        crew: input.crew,
        crewBriefs: input.crewBriefs,
        crewRefusedBy: input.crewRefusedBy,
        crewReplies: input.crewReplies,
        crewMessages: input.crewMessages,
      },
      input.version,
    );
  }
  quote(user: User, id: string, input: QuoteInput, replaceQuoteId?: string) {
    return createQuote(
      {
        bookings: this.bookings,
        catalogue: this.catalogue,
        accounting: this.accounting,
        ids: this.ids,
        clock: this.clock,
        getBooking: (actor, bookingId) => this.get(actor, bookingId),
      },
      user,
      id,
      input,
      replaceQuoteId,
    );
  }
  updateQuoteKind(...args: Parameters<MovingUseCases['updateQuoteKind']>) {
    return updateQuoteKind(
      { bookings: this.bookings, clock: this.clock, getBooking: this.get.bind(this) },
      ...args,
    );
  }
  async applyCurrentPricingSnapshot(user: User, id: string, version: number) {
    return applyCurrentPricingSnapshot(
      {
        bookings: this.bookings,
        catalogue: this.catalogue,
        accounting: this.accounting,
        clock: this.clock,
        getBooking: (actor, bookingId) => this.get(actor, bookingId),
      },
      user,
      id,
      version,
    );
  }
  private capturePricingSnapshot(vehiclePrices: Record<string, [number, number, number]>) {
    return captureMovingPricingSnapshot(
      { catalogue: this.catalogue, accounting: this.accounting, clock: this.clock },
      { vehiclePrices },
    );
  }
  async delete(user: User, id: string) {
    return deleteBooking(this.bookings, user, id);
  }
  async trashed(user: User) {
    return listTrashedBookings(this.bookings, user);
  }
  async restore(user: User, id: string) {
    return restoreTrashedBooking(this.bookings, user, id);
  }
  async purge(user: User, id: string) {
    return purgeTrashedBooking(this.bookings, user, id);
  }
}
