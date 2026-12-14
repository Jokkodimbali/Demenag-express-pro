import type { Express } from 'express';
import { z } from 'zod';
import type { Access } from './access.js';
import { getActor } from './actor.js';
import { withoutSnapshotImages } from './booking-list-payload.js';
import type { Dependencies } from './dependencies.js';
import type { NotificationPublisher } from '../../../application/ports/index.js';
import { messages } from '../../../domain/shared/messages/fr.js';
import {
  bookingSchema,
  bookingCrewSchema,
  bookingRouteUpdateSchema,
  driverAssignmentSchema,
  estimateSchema,
  adminEstimateSchema,
  quoteSchema,
  statusSchema,
  tripPhotosSchema,
  vehicleSlotAvailabilitySchema,
  vehicleAvailabilityCalendarSchema,
  workPlanReviewSchema,
} from './schemas.js';
import { apiRoutes } from './routes.js';
export function registerBookingRoutes(
  app: Express,
  deps: Pick<Dependencies, 'moving'>,
  access: Pick<Access, 'authenticate' | 'admin'>,
  notifications?: NotificationPublisher,
) {
  const { authenticate, admin } = access;
  const notify = async (
    title: string,
    message: string,
    recipients: { userIds?: string[]; roles?: ('client' | 'admin' | 'driver')[] },
    bookingId?: string,
  ) => {
    try {
      await notifications?.publish(
        { id: crypto.randomUUID(), title, message, createdAt: new Date().toISOString(), bookingId },
        recipients,
      );
    } catch (error) {
      console.error('Notification non envoyée après une action de réservation :', error);
    }
  };
  app.post(apiRoutes.estimates, async (req, res) => {
    const p = estimateSchema.parse(req.body);
    res.json(
      await deps.moving.estimate(
        p.vehicleId,
        p.routeId,
        p.options,
        p.workAccess,
        p.trips,
        p.distanceKmOverride,
        p.workDate,
      ),
    );
  });
  app.post(`${apiRoutes.adminEstimates}`, authenticate, admin, async (req, res) => {
    const p = adminEstimateSchema.parse(req.body);
    res.json(
      await deps.moving.estimate(
        p.vehicleId,
        p.routeId,
        p.options,
        p.workAccess,
        p.trips,
        p.distanceKmOverride,
        p.workDate,
      ),
    );
  });
  app.get(apiRoutes.bookings, authenticate, async (_req, res) =>
    res.json((await deps.moving.list(getActor(res))).map(withoutSnapshotImages)),
  );
  app.post(`${apiRoutes.bookings}/availability`, authenticate, async (req, res) => {
    const input = vehicleSlotAvailabilitySchema.parse(req.body);
    res.json(await deps.moving.checkClientVehicleSlot(getActor(res), input));
  });
  app.post(`${apiRoutes.bookings}/availability/calendar`, authenticate, async (req, res) => {
    const input = vehicleAvailabilityCalendarSchema.parse(req.body);
    res.json(await deps.moving.clientVehicleAvailabilityCalendar(getActor(res), input));
  });
  app.post(apiRoutes.bookings, authenticate, async (req, res) => {
    const actor = getActor(res);
    const input = bookingSchema.parse(req.body);
    let created = false;
    const booking = await deps.moving.create(actor, input, () => {
      created = true;
    });
    // Une demande rejouée après une coupure réseau ne notifie pas une seconde fois.
    if (!created) return void res.status(201).json(booking);
    const vehicleAvailability =
      actor.role === 'client' && booking.date
        ? await deps.moving.checkClientVehicleSlot(actor, {
            vehicleId: booking.vehicle.id,
            date: booking.date,
            timeSlot: booking.timeSlot,
            bookingId: booking.id,
          })
        : { available: true as const };
    const hasVehicleConflict = !vehicleAvailability.available;
    await notify(
      hasVehicleConflict ? 'Conflit de véhicule à vérifier' : 'Nouvelle réservation à confirmer',
      hasVehicleConflict
        ? `La réservation ${booking.reference} de ${booking.customerName} a été enregistrée pour le ${booking.date} à ${booking.timeSlot}, mais le véhicule ${booking.vehicle.name} est déjà réservé sur ce créneau. Vérifiez le planning avant de confirmer.`
        : messages.notificationNouvelleReservation(
            booking.reference,
            booking.customerName,
            booking.date,
            booking.timeSlot,
          ),
      { roles: ['admin'] },
      booking.id,
    );
    res.status(201).json(booking);
  });
  app.patch(apiRoutes.clientBookingRequest, authenticate, async (req, res) => {
    const p = bookingSchema.extend({ version: z.number().int().positive() }).parse(req.body);
    res.json(
      await deps.moving.updateClientRequest(
        getActor(res),
        z.uuid().parse(req.params.id),
        p,
        p.version,
      ),
    );
  });
  app.patch(`${apiRoutes.bookings}/:id/admin-edit`, authenticate, admin, async (req, res) => {
    const p = bookingSchema.extend({ version: z.number().int().positive() }).parse(req.body);
    res.json(
      await deps.moving.updateAdminRequest(
        getActor(res),
        z.uuid().parse(req.params.id),
        p,
        p.version,
      ),
    );
  });
  app.get(`${apiRoutes.bookings}/trash`, authenticate, admin, async (_req, res) =>
    res.json(
      (await deps.moving.trashed(getActor(res))).map((item) => ({
        ...item,
        booking: withoutSnapshotImages(item.booking),
      })),
    ),
  );
  app.post(`${apiRoutes.bookings}/:id/restore`, authenticate, admin, async (req, res) => {
    await deps.moving.restore(getActor(res), z.uuid().parse(req.params.id));
    res.status(204).end();
  });
  app.delete(`${apiRoutes.bookings}/:id/purge`, authenticate, admin, async (req, res) => {
    await deps.moving.purge(getActor(res), z.uuid().parse(req.params.id));
    res.status(204).end();
  });
  app.get(`${apiRoutes.bookings}/:id`, authenticate, async (req, res) =>
    res.json(await deps.moving.get(getActor(res), z.uuid().parse(req.params.id))),
  );
  app.post(`${apiRoutes.bookings}/:id/reminders`, authenticate, async (req, res) =>
    res.json(await deps.moving.recordBookingReminder(getActor(res), z.uuid().parse(req.params.id))),
  );
  app.delete(`${apiRoutes.bookings}/:id`, authenticate, admin, async (req, res) => {
    await deps.moving.delete(getActor(res), z.uuid().parse(req.params.id));
    res.status(204).end();
  });
  app.patch(`${apiRoutes.bookings}/:id/status`, authenticate, async (req, res) => {
    const p = statusSchema.parse(req.body);
    const booking = await deps.moving.status(
      getActor(res),
      z.uuid().parse(req.params.id),
      p.status,
      p.version,
    );
    await notify(
      'Statut de réservation mis à jour',
      messages.notificationStatutReservation(booking.reference, booking.status),
      { userIds: [booking.userId], roles: ['admin'] },
      booking.id,
    );
    res.json(booking);
  });
  app.post(`${apiRoutes.bookings}/:id/trips/start`, authenticate, async (req, res) => {
    const p = tripPhotosSchema.parse(req.body);
    const actor = getActor(res);
    const booking = await deps.moving.startTrip(actor, z.uuid().parse(req.params.id), p.photos);
    await notify(
      'Course démarrée',
      `${booking.reference} : ${actor.role === 'admin' ? 'l’administration a démarré' : 'le chauffeur a envoyé les preuves et démarré'} la course ${booking.trips?.length ?? 1}.`,
      { roles: ['admin'] },
      booking.id,
    );
    res.status(201).json(booking);
  });
  app.post(`${apiRoutes.bookings}/:id/trips/finish`, authenticate, async (req, res) => {
    const p = tripPhotosSchema.parse(req.body);
    const actor = getActor(res);
    const booking = await deps.moving.finishTrip(actor, z.uuid().parse(req.params.id), p.photos);
    await notify(
      actor.role === 'admin'
        ? 'Course terminée par l’administration'
        : 'Course terminée · preuves reçues',
      `${booking.reference} : ${actor.role === 'admin' ? 'l’administration a terminé' : 'le chauffeur a terminé avec preuves'} la course ${booking.trips?.length ?? 1}.`,
      { roles: ['admin'] },
      booking.id,
    );
    res.json(booking);
  });
  app.post(`${apiRoutes.bookings}/:id/driver-finished`, authenticate, async (req, res) => {
    res.json(await deps.moving.finishDriverWork(getActor(res), z.uuid().parse(req.params.id)));
  });
  app.patch(`${apiRoutes.bookings}/:id/schedule`, authenticate, async (req, res) => {
    const p = z
      .object({
        date: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()]),
        timeSlot: z.union([z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), z.literal('')]),
        version: z.number().int().positive(),
      })
      .refine((schedule) => !schedule.date || Boolean(schedule.timeSlot), {
        path: ['timeSlot'],
        message: messages.creneauInvalide,
      })
      .parse(req.body);
    res.json(
      await deps.moving.schedule(
        getActor(res),
        z.uuid().parse(req.params.id),
        p.date || null,
        p.timeSlot,
        p.version,
      ),
    );
  });
  app.patch(`${apiRoutes.bookings}/:id/notes`, authenticate, async (req, res) => {
    const p = z
      .object({ notes: z.string().trim().max(2000), version: z.number().int().positive() })
      .parse(req.body);
    res.json(
      await deps.moving.updateNotes(
        getActor(res),
        z.uuid().parse(req.params.id),
        p.notes,
        p.version,
      ),
    );
  });
  app.patch(
    `${apiRoutes.bookings}/:id/work-plan/:stepId/review`,
    authenticate,
    async (req, res) => {
      const p = workPlanReviewSchema.parse(req.body);
      res.json(
        await deps.moving.reviewWorkPlan(
          getActor(res),
          z.uuid().parse(req.params.id),
          z
            .string()
            .regex(/^[a-zA-Z0-9_-]{1,80}$/)
            .parse(req.params.stepId),
          p.status,
          p.reason,
          p.version,
          p.actualTime,
          p.photo,
          { cause: p.cause, severity: p.severity, correctiveAction: p.correctiveAction },
        ),
      );
    },
  );
  app.patch(`${apiRoutes.bookings}/:id/route`, authenticate, admin, async (req, res) => {
    const p = bookingRouteUpdateSchema.parse(req.body);
    res.json(
      await deps.moving.updateRoute(
        getActor(res),
        z.uuid().parse(req.params.id),
        p.from,
        p.to,
        p.version,
      ),
    );
  });
  app.post(
    `${apiRoutes.bookings}/:id/pricing-snapshot/apply-current`,
    authenticate,
    admin,
    async (req, res) => {
      const p = z.object({ version: z.number().int().positive() }).parse(req.body);
      res.json(
        await deps.moving.applyCurrentPricingSnapshot(
          getActor(res),
          z.uuid().parse(req.params.id),
          p.version,
        ),
      );
    },
  );
  app.patch(`${apiRoutes.bookings}/:id/driver`, authenticate, admin, async (req, res) => {
    const p = driverAssignmentSchema.parse(req.body);
    const booking = await deps.moving.assignDriver(
      getActor(res),
      z.uuid().parse(req.params.id),
      p.driverId,
      p.version,
    );
    res.json(booking);
  });
  app.patch(apiRoutes.bookingCrew, authenticate, admin, async (req, res) => {
    const booking = await deps.moving.updateCrew(
      getActor(res),
      z.uuid().parse(req.params.id),
      bookingCrewSchema.parse(req.body),
    );
    res.json(booking);
  });
  app.post(`${apiRoutes.bookings}/:id/quotes`, authenticate, admin, async (req, res) => {
    const booking = await deps.moving.quote(
      getActor(res),
      z.uuid().parse(req.params.id),
      quoteSchema.parse(req.body),
    );
    await notify(
      'Nouveau devis disponible',
      messages.notificationDevisDisponible(booking.reference),
      { userIds: [booking.userId] },
      booking.id,
    );
    res.status(201).json(booking);
  });
  app.patch(`${apiRoutes.bookings}/:id/quotes/:quoteId`, authenticate, admin, async (req, res) => {
    res.json(
      await deps.moving.quote(
        getActor(res),
        z.uuid().parse(req.params.id),
        quoteSchema.parse(req.body),
        z.uuid().parse(req.params.quoteId),
      ),
    );
  });
  app.patch(`${apiRoutes.bookings}/:id/quote-stage`, authenticate, admin, async (req, res) => {
    const p = z
      .object({
        quoteId: z.uuid().nullable(),
        booking: bookingSchema,
        quote: quoteSchema,
      })
      .parse(req.body);
    res.json(
      await deps.moving.updateQuoteStage(
        getActor(res),
        z.uuid().parse(req.params.id),
        p.quoteId,
        p.booking,
        p.quote,
      ),
    );
  });
  app.patch(
    `${apiRoutes.bookings}/:id/quotes/:quoteId/kind`,
    authenticate,
    admin,
    async (req, res) => {
      const p = z
        .object({ kind: z.enum(['provisional', 'final']), version: z.number().int().positive() })
        .parse(req.body);
      res.json(
        await deps.moving.updateQuoteKind(
          getActor(res),
          z.uuid().parse(req.params.id),
          z.uuid().parse(req.params.quoteId),
          p.kind,
          p.version,
        ),
      );
    },
  );
}
