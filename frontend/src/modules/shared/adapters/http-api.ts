import type { ApplicationApi } from '../application/ports';
import { messages } from '../content/fr';
import { httpRoutes } from './http-routes';
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export function createHttpApi(base = import.meta.env.VITE_API_URL || '/api'): ApplicationApi {
  const sessionExpiredListeners = new Set<() => void>();
  const pendingReads = new Map<string, Promise<unknown>>();
  function sharePendingRead<T>(key: string, load: () => Promise<T>): Promise<T> {
    const pending = pendingReads.get(key);
    if (pending) return pending as Promise<T>;
    const next = load();
    pendingReads.set(key, next);
    void next
      .finally(() => {
        if (pendingReads.get(key) === next) pendingReads.delete(key);
      })
      .catch(() => undefined);
    return next;
  }
  async function request<T>(
    path: string,
    method = 'GET',
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(base + path, {
        method,
        credentials: 'include',
        signal,
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'DemenagExpress' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      throw new ApiError(messages.connexionAuServeurImpossibleReessayezDansUnInstant, 0);
    }
    if (
      response.status === 401 &&
      path !== httpRoutes.authentication.login &&
      path !== httpRoutes.authentication.register &&
      path !== httpRoutes.authentication.password
    ) {
      sessionExpiredListeners.forEach((listener) => listener());
    }
    if (response.status === 204) return undefined as T;
    const data: unknown = await response.json().catch((error: unknown) => {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      return { message: messages.reponseDuServeurInvalide };
    });
    if (!response.ok) {
      let message = messages.uneErreurEstSurvenue as string;
      if (
        typeof data === 'object' &&
        data !== null &&
        'message' in data &&
        typeof data.message === 'string'
      ) {
        message = data.message;
        if ('fields' in data && Array.isArray(data.fields)) {
          const field: unknown = data.fields[0];
          if (
            typeof field === 'object' &&
            field !== null &&
            'message' in field &&
            typeof field.message === 'string'
          )
            message += ' ' + field.message;
        }
      }
      throw new ApiError(message, response.status);
    }
    return data as T;
  }
  return {
    onSessionExpired: (listener) => {
      sessionExpiredListeners.add(listener);
      return () => {
        sessionExpiredListeners.delete(listener);
      };
    },
    changePassword: (oldPassword, newPassword) =>
      request(httpRoutes.authentication.password, 'POST', { oldPassword, newPassword }),
    requestPasswordReset: (phone) =>
      request(httpRoutes.authentication.passwordResetRequest, 'POST', { phone }),
    users: () => request(httpRoutes.users),
    clientProfiles: () => request(httpRoutes.clients),
    hiddenClients: () => request(`${httpRoutes.clients}/hidden`),
    updateClient: (phone, input) => request(`${httpRoutes.clients}/${phone}`, 'PATCH', input),
    hideClient: (phone) => request(`${httpRoutes.clients}/${phone}`, 'DELETE'),
    adminProfile: () => request(httpRoutes.adminProfile),
    accountingEntries: (month) =>
      request(`${httpRoutes.accounting}${month ? `?month=${month}` : ''}`),
    createAccountingEntry: (input) => request(httpRoutes.accounting, 'POST', input),
    voidAccountingEntry: (id) => request(`${httpRoutes.accounting}/${id}`, 'DELETE'),
    accountingConfiguration: () => request(httpRoutes.accountingConfiguration),
    saveAccountingConfiguration: (value) =>
      request(httpRoutes.accountingConfiguration, 'PUT', value),
    updateAdminProfile: (input) => request(httpRoutes.adminProfile, 'PUT', input),
    updateUser: (user) => request(`${httpRoutes.users}/${user.id}`, 'PUT', user),
    createUser: (user) => request(httpRoutes.users, 'POST', user),
    resetClientPassword: (id, password) =>
      request(httpRoutes.resetUserPassword(id), 'POST', { password }),
    drivers: () => sharePendingRead(httpRoutes.drivers, () => request(httpRoutes.drivers)),
    createDriver: (input) => request(httpRoutes.drivers, 'POST', input),
    updateDriver: (driver) => request(`${httpRoutes.drivers}/${driver.id}`, 'PUT', driver),
    deleteDriver: (id) => request(`${httpRoutes.drivers}/${id}`, 'DELETE'),
    resetDriverPassword: (id) => request(httpRoutes.resetDriverPassword(id), 'POST', {}),
    driverProfile: () => request(httpRoutes.driver.profile),
    updateDriverPhoto: (photo) => request(httpRoutes.driver.profilePhoto, 'PUT', { photo }),
    updateDriverAvailability: (availability) =>
      request(httpRoutes.driver.availability, 'PUT', availability),
    driverBookings: () => request(httpRoutes.driver.bookings),
    addEmployeeProofs: (id, kind, photos) =>
      request(`${httpRoutes.driver.bookings}/${encodeURIComponent(id)}/proofs`, 'POST', {
        kind,
        photos,
      }),
    submitEmployeeInspection: (input) =>
      request(`${httpRoutes.driver.inspections}/employee`, 'POST', input),
    driverReports: () => request(httpRoutes.driver.inspections),
    submitVehicleInspection: (input) => request(httpRoutes.driver.inspections, 'POST', input),
    reportBreakdown: (input) => request(httpRoutes.driver.breakdowns, 'POST', input),
    adminVehicleReports: () =>
      sharePendingRead(httpRoutes.vehicleReports, () => request(httpRoutes.vehicleReports)),
    updateInspectionLevel: (id, key, good) =>
      request(`${httpRoutes.vehicleInspection(id)}/item`, 'PATCH', { key, good }),
    deleteInspection: (id) => request(httpRoutes.vehicleInspection(id), 'DELETE'),
    updateEmployeeProof: (bookingId, proofId, patch) =>
      request(httpRoutes.employeeProof(bookingId, proofId), 'PATCH', patch),
    deleteEmployeeProof: (bookingId, proofId) =>
      request(httpRoutes.employeeProof(bookingId, proofId), 'DELETE'),
    notifications: () => request(httpRoutes.notifications),
    markNotificationRead: (id) => request(`${httpRoutes.notifications}/${id}/read`, 'PATCH'),
    markAllNotificationsRead: () => request(`${httpRoutes.notifications}/read-all`, 'PATCH'),
    announceDrivers: (title, message) => request(httpRoutes.announce, 'POST', { title, message }),
    catalogue: () => sharePendingRead(httpRoutes.catalogue, () => request(httpRoutes.catalogue)),
    inventoryIllustration: async (key) =>
      (await request<{ image: string | null }>(httpRoutes.inventoryIllustration(key))).image,
    saveInventoryIllustration: (key, image) =>
      request(httpRoutes.inventoryIllustration(key), 'PUT', { image }),
    adminQuoteDraft: async () =>
      (await request<{ draft: unknown | null }>(httpRoutes.adminQuoteDraft)).draft,
    saveAdminQuoteDraft: (draft) => request(httpRoutes.adminQuoteDraft, 'PUT', { draft }),
    clearAdminQuoteDraft: () => request(httpRoutes.adminQuoteDraft, 'DELETE'),
    googleMapsApiKey: async () => (await request<{ key: string }>(httpRoutes.googleMapsKey)).key,
    updateGoogleMapsApiKey: (key) => request(httpRoutes.googleMapsKey, 'PUT', { key }),
    tollPoints: () => sharePendingRead(httpRoutes.tollPoints, () => request(httpRoutes.tollPoints)),
    createTollPoint: (input) => request(httpRoutes.tollPoints, 'POST', input),
    updateTollPoint: (id, input) => request(`${httpRoutes.tollPoints}/${id}`, 'PUT', input),
    deleteTollPoint: (id) => request(`${httpRoutes.tollPoints}/${id}`, 'DELETE'),
    updateCatalogue: (value) => request(httpRoutes.catalogue, 'PUT', value),
    claudeStatus: () => request(httpRoutes.claude.base),
    connectClaudeKey: (key) => request(httpRoutes.claude.key, 'PUT', { key }),
    selectClaudeModel: (model) => request(httpRoutes.claude.model, 'PUT', { model }),
    testClaude: () => request(httpRoutes.claude.test, 'POST'),
    disconnectClaude: () => request(httpRoutes.claude.base, 'DELETE'),
    completeClaude: async (input) =>
      (await request<{ text: string }>(httpRoutes.claude.completion, 'POST', input)).text,
    deleteVehicle: (id) =>
      request(`${httpRoutes.catalogue}/vehicles/${encodeURIComponent(id)}`, 'DELETE'),
    me: () =>
      sharePendingRead(httpRoutes.authentication.current, () =>
        request(httpRoutes.authentication.current),
      ),
    login: (identifier, password) =>
      request(httpRoutes.authentication.login, 'POST', {
        identifier,
        ...(password ? { password } : {}),
      }),
    register: (name, phone, password, role = 'client') =>
      request(httpRoutes.authentication.register, 'POST', {
        role,
        phone,
        ...(role === 'client' ? { name, password } : {}),
      }),
    logout: () => request(httpRoutes.authentication.logout, 'POST'),
    bookings: () => sharePendingRead(httpRoutes.bookings, () => request(httpRoutes.bookings)),
    booking: (id) => request(`${httpRoutes.bookings}/${id}`),
    checkClientVehicleSlotAvailability: (input, signal) =>
      request(httpRoutes.bookingAvailability, 'POST', input, signal),
    checkClientVehicleAvailabilityCalendar: (input, signal) =>
      request(httpRoutes.bookingAvailabilityCalendar, 'POST', input, signal),
    deleteBooking: (id) => request(`${httpRoutes.bookings}/${id}`, 'DELETE'),
    trashedBookings: () => request(`${httpRoutes.bookings}/trash`),
    restoreBooking: (id) => request(`${httpRoutes.bookings}/${id}/restore`, 'POST'),
    purgeBooking: (id) => request(`${httpRoutes.bookings}/${id}/purge`, 'DELETE'),
    createBooking: (input) => request(httpRoutes.bookings, 'POST', input),
    updateClientBooking: (id, input, version) =>
      request(httpRoutes.bookingClientRequest(id), 'PATCH', { ...input, version }),
    updateAdminBooking: (id, input, version) =>
      request(`${httpRoutes.bookings}/${id}/admin-edit`, 'PATCH', { ...input, version }),
    recordBookingReminder: (id) => request(httpRoutes.bookingReminders(id), 'POST'),
    status: (id, status, version) =>
      request(`${httpRoutes.bookings}/${id}/status`, 'PATCH', { status, version }),
    startBookingTrip: (id, photos) =>
      request(`${httpRoutes.bookingTrips(id)}/start`, 'POST', { photos }),
    finishBookingTrip: (id, photos) =>
      request(`${httpRoutes.bookingTrips(id)}/finish`, 'POST', { photos }),
    finishDriverWork: (id) => request(httpRoutes.bookingDriverFinished(id), 'POST'),
    schedule: (id, date, timeSlot, version) =>
      request(`${httpRoutes.bookings}/${id}/schedule`, 'PATCH', { date, timeSlot, version }),
    updateBookingNotes: (id, notes, version) =>
      request(`${httpRoutes.bookings}/${id}/notes`, 'PATCH', { notes, version }),
    reviewWorkPlan: (id, stepId, status, reason, version, actualTime, photo, details) =>
      request(httpRoutes.bookingWorkPlanReview(id, stepId), 'PATCH', {
        status,
        reason,
        version,
        actualTime,
        photo,
        ...details,
      }),
    updateBookingRoute: (id, from, to, version) =>
      request(httpRoutes.bookingRoute(id), 'PATCH', { from, to, version }),
    applyCurrentPricingSnapshot: (id, version) =>
      request(httpRoutes.bookingApplyCurrentPricing(id), 'POST', { version }),
    assignDriver: (id, driverId, version) =>
      request(`${httpRoutes.bookings}/${id}/driver`, 'PATCH', { driverId, version }),
    updateCrew: (id, input) => request(`${httpRoutes.bookings}/${id}/crew`, 'PATCH', input),
    quote: (id, input) => request(`${httpRoutes.bookings}/${id}/quotes`, 'POST', input),
    updateQuote: (id, quoteId, input) =>
      request(`${httpRoutes.bookings}/${id}/quotes/${quoteId}`, 'PATCH', input),
    updateQuoteStage: (id, quoteId, booking, quote) =>
      request(`${httpRoutes.bookings}/${id}/quote-stage`, 'PATCH', {
        quoteId,
        booking,
        quote,
      }),
    updateQuoteKind: (id, quoteId, kind, version) =>
      request(`${httpRoutes.bookings}/${id}/quotes/${quoteId}/kind`, 'PATCH', { kind, version }),
    route: (from, to) => request(httpRoutes.maps.route, 'POST', { from, to }),
    search: (query) => request(`${httpRoutes.maps.search}?q=${encodeURIComponent(query)}`),
    reverse: (point) => request(`${httpRoutes.maps.reverse}?lat=${point[0]}&lon=${point[1]}`),
    estimate: (
      vehicleId,
      routeId,
      options,
      signal,
      workAccess,
      trips,
      distanceKmOverride,
      workDate,
      administrativeQuote = false,
    ) =>
      request(
        administrativeQuote ? httpRoutes.adminEstimates : httpRoutes.estimates,
        'POST',
        {
          vehicleId,
          routeId,
          options,
          workAccess,
          trips,
          ...(distanceKmOverride == null ? {} : { distanceKmOverride }),
          workDate,
        },
        signal,
      ),
  };
}
