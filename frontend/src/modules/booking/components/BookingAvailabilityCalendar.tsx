import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Catalogue } from '../../shared/domain/model';
import { useApp } from '../../shared/application/context';

function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function dateFromKey(value: string) {
  return new Date(`${value}T00:00:00`);
}

function monthLabel(date: Date) {
  return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(date);
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(dateFromKey(value));
}

export function BookingAvailabilityCalendar({
  catalogue,
  vehicleId,
  date,
  timeSlot,
  bookingId,
  onDateChange,
  onTimeSlotChange,
}: {
  catalogue: Catalogue;
  vehicleId: string;
  date: string;
  timeSlot: string;
  bookingId?: string;
  onDateChange: (date: string) => void;
  onTimeSlotChange: (timeSlot: string) => void;
}) {
  const { api } = useApp();
  const [viewMonth, setViewMonth] = useState(() => (date ? dateFromKey(date) : new Date()));
  const [unavailableSlots, setUnavailableSlots] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const slots = useMemo(
    () =>
      (catalogue.settings.enabledSlots.length
        ? catalogue.settings.enabledSlots
        : [{ label: 'Matin (8h – 12h)', startHour: 8 }]
      ).map((slot) => `${String(slot.startHour).padStart(2, '0')}:00`),
    [catalogue.settings.enabledSlots],
  );
  const monthStart = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1);
  const monthEnd = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const maxDate = new Date(today);
  maxDate.setDate(maxDate.getDate() + catalogue.settings.maxAdvanceDays);
  const todayKey = localDateKey(today);
  const maxDateKey = localDateKey(maxDate);
  const queryFrom = localDateKey(monthStart < today ? today : monthStart);
  const queryTo = localDateKey(monthEnd > maxDate ? maxDate : monthEnd);
  const monthDates = Array.from({ length: monthEnd.getDate() }, (_, index) =>
    localDateKey(new Date(viewMonth.getFullYear(), viewMonth.getMonth(), index + 1)),
  );
  const emptyCells = (monthStart.getDay() + 6) % 7;
  const canGoPrevious =
    viewMonth.getFullYear() > today.getFullYear() || viewMonth.getMonth() > today.getMonth();
  const canGoNext =
    monthEnd.getFullYear() < maxDate.getFullYear() || monthEnd.getMonth() < maxDate.getMonth();

  useEffect(() => {
    if (!vehicleId || queryFrom > queryTo) {
      setUnavailableSlots(new Set());
      setLoading(false);
      setLoadError(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setLoadError(false);
    void api
      .checkClientVehicleAvailabilityCalendar(
        {
          vehicleId,
          fromDate: queryFrom,
          toDate: queryTo,
          ...(bookingId ? { bookingId } : {}),
        },
        controller.signal,
      )
      .then((result) => {
        if (controller.signal.aborted) return;
        setUnavailableSlots(
          new Set(result.unavailableSlots.map((slot) => `${slot.date}|${slot.timeSlot}`)),
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setUnavailableSlots(new Set());
          setLoadError(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, bookingId, queryFrom, queryTo, vehicleId]);

  useEffect(() => {
    if (!date) return;
    const selectedDate = dateFromKey(date);
    setViewMonth((current) =>
      selectedDate.getFullYear() !== current.getFullYear() ||
      selectedDate.getMonth() !== current.getMonth()
        ? selectedDate
        : current,
    );
  }, [date]);

  const selectedDate = date || todayKey;
  const isBusy = (day: string, slot: string) => unavailableSlots.has(`${day}|${slot}`);
  const isWithinNotice = (day: string, slot: string) =>
    new Date(`${day}T${slot}:00`).getTime() >=
    Date.now() + catalogue.settings.minNoticeHours * 3600000;
  const selectedDaySlots = slots.map((slot) => ({
    slot,
    busy: isBusy(selectedDate, slot),
    withinNotice: isWithinNotice(selectedDate, slot),
  }));
  const goToMonth = (offset: number) =>
    setViewMonth((current) => new Date(current.getFullYear(), current.getMonth() + offset, 1));

  return (
    <aside className="booking-availability" aria-label="Disponibilité du véhicule sélectionné">
      <header className="booking-availability-header">
        <div>
          <strong>Disponibilités du véhicule</strong>
          <small>Choisissez un jour puis un horaire</small>
        </div>
        <div className="booking-availability-month-nav">
          <button
            type="button"
            aria-label="Mois précédent"
            onClick={() => goToMonth(-1)}
            disabled={!canGoPrevious}
          >
            <ChevronLeft size={17} />
          </button>
          <span aria-live="polite">{monthLabel(viewMonth)}</span>
          <button
            type="button"
            aria-label="Mois suivant"
            onClick={() => goToMonth(1)}
            disabled={!canGoNext}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </header>

      <div className="booking-availability-weekdays" aria-hidden="true">
        {['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((weekday) => (
          <span key={weekday}>{weekday}</span>
        ))}
      </div>
      <div className="booking-availability-days" aria-label={monthLabel(viewMonth)}>
        {Array.from({ length: emptyCells }, (_, index) => (
          <span className="booking-availability-empty" key={`empty-${index}`} />
        ))}
        {monthDates.map((day) => {
          const inRange = day >= todayKey && day <= maxDateKey;
          const busyCount = slots.filter((slot) => isBusy(day, slot)).length;
          const availableCount = slots.filter(
            (slot) => isWithinNotice(day, slot) && !isBusy(day, slot),
          ).length;
          const selected = day === date;
          const full = inRange && busyCount === slots.length;
          return (
            <button
              type="button"
              key={day}
              className={`booking-availability-day${selected ? ' is-selected' : ''}${full ? ' is-full' : ''}`}
              disabled={!inRange}
              aria-pressed={selected}
              aria-label={`${dateLabel(day)} : ${loading ? 'vérification en cours' : loadError ? 'disponibilité à vérifier' : full ? 'aucun créneau libre' : `${availableCount} créneau${availableCount > 1 ? 'x' : ''} libre${availableCount > 1 ? 's' : ''}`}`}
              title={
                loading
                  ? 'Vérification des horaires en cours'
                  : loadError
                    ? 'Disponibilité à vérifier'
                    : full
                      ? 'Tous les horaires sont déjà réservés'
                      : `${availableCount} horaire(s) disponible(s)`
              }
              onClick={() => onDateChange(day)}
            >
              <strong>{Number(day.slice(-2))}</strong>
              <small>
                {!inRange
                  ? '—'
                  : loading
                    ? '…'
                    : loadError
                      ? '?'
                      : `${availableCount}/${slots.length}`}
              </small>
            </button>
          );
        })}
      </div>
      <p className="booking-availability-legend">Créneaux libres / créneaux proposés</p>

      <div className="booking-availability-slots">
        <strong>Horaires · {dateLabel(selectedDate)}</strong>
        <div>
          {selectedDaySlots.map(({ slot, busy, withinNotice }) => {
            const selectable = !loading && !loadError && withinNotice && !(busy && bookingId);
            return (
              <button
                type="button"
                key={slot}
                className={`booking-availability-slot${timeSlot === slot ? ' is-selected' : ''}${busy ? ' is-busy' : ''}`}
                aria-pressed={timeSlot === slot && date === selectedDate}
                aria-label={`${slot}${busy ? (bookingId ? ', déjà réservé et indisponible' : ', déjà réservé, demande possible sous confirmation') : ', disponible'}`}
                title={
                  loading
                    ? 'Vérification en cours'
                    : loadError
                      ? 'Disponibilité à vérifier'
                      : busy
                        ? 'Ce créneau est déjà réservé. Votre nouvelle demande reste possible et sera confirmée par l’équipe.'
                        : 'Horaire disponible'
                }
                disabled={!selectable}
                onClick={() => {
                  onDateChange(selectedDate);
                  onTimeSlotChange(slot);
                }}
              >
                {slot}
                <small>
                  {loading
                    ? 'Vérification…'
                    : loadError
                      ? 'À vérifier'
                      : busy
                        ? 'Indisponible'
                        : 'Libre'}
                </small>
              </button>
            );
          })}
        </div>
        <p className="booking-availability-note" aria-live="polite">
          {loading
            ? 'Actualisation des disponibilités…'
            : loadError
              ? 'Les disponibilités ne peuvent pas être chargées pour le moment.'
              : bookingId
                ? 'Les horaires déjà pris sont signalés. Votre réservation actuelle est exclue de ce contrôle.'
                : 'Un horaire déjà demandé reste sélectionnable pour envoyer une demande ; l’équipe vérifiera et confirmera le rendez-vous.'}
        </p>
      </div>
    </aside>
  );
}
