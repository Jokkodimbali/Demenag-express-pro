import type {
  AccountingFinanceConfiguration,
  AccountingEntry,
  ManualAccountingInput,
} from '../../domain/shared/model.js';
export type {
  AccountingFinanceConfiguration,
  AccountingEntry,
  ManualAccountingInput,
} from '../../domain/shared/model.js';
import type {
  Booking,
  Catalogue,
  Driver,
  Route,
  RouteTicket,
  Role,
  Settings,
  TollPoint,
  TollPointInput,
  User,
  UserCredentials,
  Vehicle,
} from '../../domain/shared/model.js';
export type Notification = {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  bookingId?: string;
  readAt?: string | null;
};
export interface AccountingRepository {
  list(month?: string): Promise<AccountingEntry[]>;
  create(input: ManualAccountingInput): Promise<AccountingEntry>;
  void(id: string): Promise<boolean>;
  configuration(): Promise<AccountingFinanceConfiguration | null>;
  saveConfiguration(value: AccountingFinanceConfiguration): Promise<void>;
}
export type NotificationDelivery = { userId: string; notification: Notification };
export interface NotificationRepository {
  list(userId: string): Promise<Notification[]>;
  unreadCount(userId: string): Promise<number>;
  markRead(userId: string, notificationId: string): Promise<void>;
  markAllRead(userId: string): Promise<void>;
  publish(
    notification: Notification,
    recipients: { userIds?: string[]; roles?: Role[] },
  ): Promise<NotificationDelivery[]>;
}
export interface NotificationPublisher {
  subscribe(user: User, send: (notification: Notification) => void): () => void;
  publish(
    notification: Notification,
    recipients: { userIds?: string[]; roles?: Role[] },
  ): Promise<void>;
}
export interface UserRepository {
  findByPhone(phone: string): Promise<UserCredentials | null>;
  findByEmail(email: string): Promise<UserCredentials | null>;
  create(user: UserCredentials): Promise<User>;
  delete(userId: string): Promise<void>;
  updatePassword(userId: string, hash: string): Promise<void>;
  requestPasswordReset?(userId: string, requestedAt: Date): Promise<void>;
  updateProfile(
    userId: string,
    name: string,
    phone: string,
    photo?: string | null,
    email?: string | null,
  ): Promise<User>;
}
export interface SessionRepository {
  create(hash: string, userId: string, expiresAt: Date): Promise<void>;
  findUser(hash: string): Promise<User | null>;
  delete(hash: string): Promise<void>;
  deleteForUser(userId: string): Promise<void>;
}
export interface CatalogueRepository {
  get(): Promise<Catalogue>;
  update(vehicles: Vehicle[], settings: Settings): Promise<void>;
  googleMapsApiKey(): Promise<string>;
  updateGoogleMapsApiKey(value: string): Promise<void>;
  inventoryIllustration(key: string): Promise<string | null>;
  saveInventoryIllustration(key: string, image: string): Promise<void>;
  adminQuoteDraft(userId: string): Promise<unknown | null>;
  saveAdminQuoteDraft(userId: string, draft: unknown): Promise<void>;
  clearAdminQuoteDraft(userId: string): Promise<void>;
  removeVehicle(id: string): Promise<void>;
  listTollPoints(): Promise<TollPoint[]>;
  createTollPoint(input: TollPointInput): Promise<TollPoint>;
  updateTollPoint(id: string, input: TollPointInput): Promise<TollPoint>;
  deleteTollPoint(id: string): Promise<void>;
}
export type ClaudeModel = { id: string; name: string };
export type ClaudeConfiguration = {
  model: string;
  models: ClaudeModel[];
};
export type ClaudeMessage = { role: 'user' | 'assistant'; content: string };
export type ClaudeCompletionInput = {
  system?: string;
  prompt?: string;
  messages?: ClaudeMessage[];
  maxTokens?: number;
};
export interface ClaudeConfigurationRepository {
  find(): Promise<ClaudeConfiguration | null>;
  apiKey(): Promise<string | null>;
  saveKey(key: string, value: ClaudeConfiguration): Promise<void>;
  updateModel(model: string): Promise<void>;
  remove(): Promise<void>;
}
export interface BookingRepository {
  list(userId?: string, vehicleId?: string, includeTripPhotos?: boolean): Promise<Booking[]>;
  find(id: string): Promise<Booking | null>;
  findByRequestId?(userId: string, requestId: string): Promise<Booking | null>;
  create(booking: Booking, requestId: string): Promise<Booking>;
  update(booking: Booking, expectedVersion: number): Promise<Booking>;
  startTrip(bookingId: string, photos: string[]): Promise<void>;
  addTripLoadingPhotos(bookingId: string, photos: string[]): Promise<void>;
  finishTrip(bookingId: string, photos: string[]): Promise<void>;
  delete?(id: string): Promise<void>;
  trashed?(): Promise<{ booking: Booking; deletedAt: string }[]>;
  restore?(id: string): Promise<boolean>;
  purge?(id: string): Promise<boolean>;
}
export interface DriverRepository {
  list(): Promise<Driver[]>;
  vehicleExists(id: string): Promise<boolean>;
  find(id: string): Promise<Driver | null>;
  findByUserId(userId: string): Promise<Driver | null>;
  create(driver: Driver): Promise<Driver>;
  update(driver: Driver): Promise<Driver>;
  delete?(id: string): Promise<void>;
}
export type VehicleInspectionInput = {
  vehicleId?: string;
  reference?: boolean;
  levels: Record<string, 'good' | 'low' | 'empty'>;
  condition: 'good' | 'attention' | 'unsafe';
  notes: string;
  photos: string[];
};
export type BreakdownInput = {
  description: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  photos: string[];
};
export type VehicleReportRecord = Record<string, unknown>;
export interface VehicleReportRepository {
  createInspection(
    driverId: string,
    vehicleId: string,
    date: string,
    input: VehicleInspectionInput,
  ): Promise<VehicleReportRecord>;
  createBreakdown(
    driverId: string,
    vehicleId: string,
    input: BreakdownInput,
  ): Promise<VehicleReportRecord>;
  updateInspectionLevel(
    id: string,
    key: string,
    level: 'good' | 'low',
  ): Promise<VehicleReportRecord>;
  deleteInspection(id: string): Promise<void>;
  listInspections(): Promise<VehicleReportRecord[]>;
  listBreakdowns(): Promise<VehicleReportRecord[]>;
  listDriverInspections(driverId: string): Promise<VehicleReportRecord[]>;
  listDriverBreakdowns(driverId: string): Promise<VehicleReportRecord[]>;
  findInspection(driverId: string, date: string): Promise<VehicleReportRecord | null>;
}
export type RoutePriceTicket = Pick<RouteTicket, 'from' | 'to' | 'distanceKm' | 'expiresAt'>;
export interface RouteTicketCodec {
  issue(route: Route, expiresAt: string): RouteTicket;
  find(id: string): RoutePriceTicket | null;
}
export interface RoutingProvider {
  route(from: [number, number], to: [number, number]): Promise<Route>;
  search(query: string): Promise<{ label: string; point: [number, number] }[]>;
  reverse(point: [number, number]): Promise<string>;
}
export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(password: string, hash: string): Promise<boolean>;
}
export interface TokenProvider {
  create(): string;
  digest(token: string): string;
}
export interface Clock {
  now(): Date;
}
export interface IdGenerator {
  next(): string;
}
export interface AdministrationRepository {
  listUsers(): Promise<User[]>;
  listHiddenClients(): Promise<{ phone: string; hiddenAt: string }[]>;
  listClientProfiles(): Promise<{ phone: string; name: string; address: string }[]>;
  hideClient(phone: string): Promise<{ phone: string; hiddenAt: string }>;
  updateClient(phone: string, name: string, nextPhone: string, address: string): Promise<void>;
  transaction<T>(work: (repository: AdministrationTransaction) => Promise<T>): Promise<T>;
}
export interface AdministrationTransaction {
  findUser(id: string): Promise<User | null>;
  countActiveAdministrators(): Promise<number>;
  saveUser(user: User): Promise<User>;
  revokeSessions(userId: string): Promise<void>;
  resetClientPassword?(userId: string, passwordHash: string): Promise<void>;
}
