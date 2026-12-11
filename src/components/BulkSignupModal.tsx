import { useEffect, useState } from 'react';
import { addMonths, endOfMonth, format, isSameMonth, parseISO, startOfMonth } from 'date-fns';
import { de } from 'date-fns/locale';
import { Check, ChevronLeft, ChevronRight, ListChecks, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  createTrainingEntry,
  getEntriesWithScheduledTrainers,
  getOverridesByClub,
} from '../lib/supabaseService';
import { calculateTrainingSlotsForMonth, formatMonthYear } from '../utils/calendarUtils';
import type { TrainingDay, TrainingEntry, TrainingSlot } from '../types';
import Modal from './ui/Modal';
import Button from './ui/Button';

interface BulkSignupModalProps {
  clubId: string;
  trainingDays: TrainingDay[];
  initialMonth: Date;
  onClose: () => void;
  onSaved: () => void;
}

const slotKey = (slot: TrainingSlot) =>
  `${slot.date}|${slot.isExtra ? `extra-${slot.overrideId}` : `day-${slot.trainingDayId}`}`;

/**
 * Trainer trägt sich in einem Schritt für viele Trainings ein.
 * Die Auswahl bleibt beim Blättern zwischen den Monaten erhalten.
 */
export default function BulkSignupModal({
  clubId,
  trainingDays,
  initialMonth,
  onClose,
  onSaved,
}: BulkSignupModalProps) {
  const { trainer } = useAuth();
  const currentMonth = startOfMonth(new Date());
  const [month, setMonth] = useState(
    initialMonth < currentMonth ? currentMonth : startOfMonth(initialMonth)
  );
  const [data, setData] = useState<{
    month: Date;
    slots: TrainingSlot[];
    entries: TrainingEntry[];
  } | null>(null);
  const [selected, setSelected] = useState<Map<string, TrainingSlot>>(new Map());
  const [reloadCount, setReloadCount] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    let isOutdated = false;
    const start = format(month, 'yyyy-MM-dd');
    const end = format(endOfMonth(month), 'yyyy-MM-dd');

    Promise.all([
      getOverridesByClub(clubId, start, end),
      getEntriesWithScheduledTrainers(clubId, start, end),
    ])
      .then(([overrides, entries]) => {
        if (isOutdated) return;
        const today = format(new Date(), 'yyyy-MM-dd');
        const slots = calculateTrainingSlotsForMonth(
          month.getFullYear(),
          month.getMonth(),
          trainingDays,
          overrides
        ).filter((s) => !s.isCancelled && !s.isEvent && s.date >= today);
        setData({ month, slots, entries });
      })
      .catch((err) => {
        console.error('Error loading trainings:', err);
        if (!isOutdated) setError('Die Trainings konnten nicht geladen werden.');
      });

    return () => {
      isOutdated = true;
    };
  }, [clubId, month, trainingDays, reloadCount]);

  if (!trainer) return null;

  // Während des Ladens keine Daten eines anderen Monats anzeigen
  const monthData = data?.month === month ? data : null;

  const isSignedUp = (slot: TrainingSlot) =>
    !!monthData?.entries.some(
      (e) =>
        e.trainer_id === trainer.id &&
        e.training_date === slot.date &&
        (slot.isExtra
          ? e.override_id === slot.overrideId
          : e.training_day_id === slot.trainingDayId)
    );

  const slotsByDate = new Map<string, TrainingSlot[]>();
  monthData?.slots.forEach((slot) => {
    slotsByDate.set(slot.date, [...(slotsByDate.get(slot.date) ?? []), slot]);
  });

  const changeMonth = (offset: number) => {
    setError('');
    setSuccess('');
    setMonth(addMonths(month, offset));
  };

  const toggle = (slot: TrainingSlot) => {
    setError('');
    setSuccess('');
    const next = new Map(selected);
    const key = slotKey(slot);
    if (next.has(key)) next.delete(key);
    else next.set(key, slot);
    setSelected(next);
  };

  const handleSave = async () => {
    setIsSaving(true);
    setError('');
    setSuccess('');

    // Fehlgeschlagene bleiben ausgewählt, damit man sie erneut speichern kann
    const failed = new Map<string, TrainingSlot>();
    for (const [key, slot] of selected) {
      try {
        await createTrainingEntry({
          club_id: clubId,
          training_day_id: slot.isExtra ? null : slot.trainingDayId,
          override_id: slot.isExtra ? slot.overrideId : undefined,
          training_date: slot.date,
          trainer_id: trainer.id,
          trainer_name: trainer.name,
        });
      } catch (err: any) {
        // 23505 = bereits eingetragen, das ist kein Fehler
        if (err?.code !== '23505') failed.set(key, slot);
      }
    }

    const saved = selected.size - failed.size;
    if (saved > 0) {
      setSuccess(`${saved} ${saved === 1 ? 'Training' : 'Trainings'} eingetragen.`);
    }
    if (failed.size > 0) {
      setError(
        `Nicht gespeichert: ${[...failed.values()]
          .map((s) => `${format(parseISO(s.date), 'd.M.')} ${s.timeStart.slice(0, 5)}`)
          .join(', ')}. Bitte versuche es erneut.`
      );
    }
    setSelected(failed);
    setReloadCount((count) => count + 1);
    setIsSaving(false);
    onSaved();
  };

  return (
    <Modal
      title="Mehrere eintragen"
      subtitle="Tippe alle Trainings an, bei denen du dabei bist."
      icon={<ListChecks className="w-5 h-5" />}
      onClose={onClose}
      maxWidth="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSaving}>
            Schliessen
          </Button>
          <Button onClick={handleSave} disabled={selected.size === 0 || isSaving}>
            {isSaving
              ? 'Speichere...'
              : selected.size === 0
              ? 'Eintragen'
              : `${selected.size} ${selected.size === 1 ? 'Training' : 'Trainings'} eintragen`}
          </Button>
        </>
      }
    >
      <div className="sticky -top-5 z-10 -mx-5 -mt-5 mb-3 flex items-center justify-between border-b border-kaisho-greyLight bg-white px-5 py-3">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => changeMonth(-1)}
          disabled={isSameMonth(month, currentMonth) || isSaving}
          aria-label="Vorheriger Monat"
        >
          <ChevronLeft className="w-5 h-5" />
        </Button>
        <span className="font-semibold text-gray-900">{formatMonthYear(month)}</span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => changeMonth(1)}
          disabled={isSaving}
          aria-label="Nächster Monat"
        >
          <ChevronRight className="w-5 h-5" />
        </Button>
      </div>

      {success && (
        <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-700">
          {success}
        </div>
      )}
      {error && (
        <div className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-700">
          {error}
        </div>
      )}

      {!monthData ? (
        !error && <Loader2 className="mx-auto my-8 w-6 h-6 animate-spin text-gray-400" />
      ) : slotsByDate.size === 0 ? (
        <p className="py-8 text-center text-sm text-gray-500">
          Keine kommenden Trainings in diesem Monat.
        </p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {[...slotsByDate].map(([date, slots]) => (
            <li key={date} className="flex items-start gap-3 py-2">
              <span className="w-20 flex-shrink-0 py-2 text-sm font-semibold text-gray-700">
                {format(parseISO(date), 'EEEEEE d.M.', { locale: de })}
              </span>
              <div className="flex flex-wrap gap-2">
                {slots.map((slot) => {
                  const signedUp = isSignedUp(slot);
                  const isChecked = signedUp || selected.has(slotKey(slot));
                  const name = slot.name || (slot.isExtra ? slot.reason || 'Extra' : '');
                  return (
                    <button
                      key={slotKey(slot)}
                      type="button"
                      onClick={() => toggle(slot)}
                      disabled={signedUp || isSaving}
                      aria-pressed={isChecked}
                      className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                        signedUp
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : isChecked
                          ? 'border-kaisho-blue bg-kaisho-blue text-white'
                          : 'border-kaisho-greyLight bg-white text-gray-700 hover:bg-kaisho-blueIce'
                      }`}
                    >
                      {isChecked && <Check className="w-4 h-4" />}
                      <span>{slot.timeStart.slice(0, 5)}</span>
                      {name && <span className="max-w-[140px] truncate opacity-75">{name}</span>}
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
