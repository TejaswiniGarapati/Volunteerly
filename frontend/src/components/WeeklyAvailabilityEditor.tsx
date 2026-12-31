import {
  AVAILABILITY_VALIDITY_LABELS,
  AVAILABILITY_VALIDITY_TYPES,
  DAY_FULL_LABELS,
  DAY_SHORT_LABELS,
  VOLUNTEER_COMMITMENT_LABELS,
  VOLUNTEER_COMMITMENTS,
  VOLUNTEER_FREQUENCY_LABELS,
  VOLUNTEER_FREQUENCIES,
  WEEKLY_DAY_ORDER,
  type AvailabilityValidityType,
  type ProgrammeDayOfWeek,
  type VolunteerCommitment,
  type VolunteerFrequency,
  type WeeklyAvailabilityDayEntry,
  type WeeklyAvailabilityDto,
} from '../utils/volunteerAvailability';

interface WeeklyAvailabilityEditorProps {
  value: WeeklyAvailabilityDto;
  onChange: (next: WeeklyAvailabilityDto) => void;
  required?: boolean;
  compact?: boolean;
}

export function WeeklyAvailabilityEditor({
  value,
  onChange,
  required = false,
  compact = false,
}: WeeklyAvailabilityEditorProps) {
  const days = value.days || [];

  const getDayEntry = (day: ProgrammeDayOfWeek): WeeklyAvailabilityDayEntry | undefined =>
    days.find((d) => d.dayOfWeek === day);

  const toggleDay = (day: ProgrammeDayOfWeek) => {
    const exists = getDayEntry(day);
    const nextDays = exists
      ? days.filter((d) => d.dayOfWeek !== day)
      : [
          ...days,
          {
            dayOfWeek: day,
            morning: false,
            afternoon: false,
            evening: true,
            customStartTime: null,
            customEndTime: null,
          },
        ].sort(
          (a, b) => WEEKLY_DAY_ORDER.indexOf(a.dayOfWeek) - WEEKLY_DAY_ORDER.indexOf(b.dayOfWeek)
        );
    onChange({...value, days: nextDays});
  };

  const updateDayEntry = (
    day: ProgrammeDayOfWeek,
    patch: Partial<WeeklyAvailabilityDayEntry>
  ) => {
    const nextDays = days.map((d) => (d.dayOfWeek === day ? {...d, ...patch} : d));
    onChange({...value, days: nextDays});
  };

  return (
    <div className={`space-y-4 ${compact ? 'text-xs' : 'text-sm'}`}>
      <div>
        <div className="flex items-center justify-between gap-2 mb-1">
          <label className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">
            Available Days &amp; Time Windows {required && <span className="text-[#991B1B]">*</span>}
          </label>
          <span className="text-[11px] text-ink-secondary font-mono">
            {days.length} day{days.length === 1 ? '' : 's'} selected
          </span>
        </div>
        <p className="text-xs text-ink-secondary mb-2.5">
          Select only the days and times you can realistically volunteer. We never assume you are available every day.
        </p>

        <div className="flex flex-wrap gap-1.5 mb-3">
          {WEEKLY_DAY_ORDER.map((day) => {
            const active = Boolean(getDayEntry(day));
            return (
              <button
                key={day}
                type="button"
                aria-pressed={active}
                onClick={() => toggleDay(day)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-sage text-white border-sage'
                    : 'bg-canvas text-ink-secondary border-border-subtle hover:border-sage/60 hover:text-ink-primary'
                }`}
              >
                {DAY_SHORT_LABELS[day]}
              </button>
            );
          })}
        </div>

        {days.length > 0 && (
          <div className="space-y-2 rounded-xl border border-border-subtle bg-canvas/50 p-3">
            {days.map((entry) => (
              <div
                key={entry.dayOfWeek}
                className="flex flex-col gap-2 pb-2.5 last:pb-0 border-b last:border-b-0 border-border-subtle/70"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink-primary w-24">
                    {DAY_FULL_LABELS[entry.dayOfWeek]}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['morning', 'afternoon', 'evening'] as const).map((slot) => {
                      const active = entry[slot];
                      const label =
                        slot === 'morning'
                          ? 'Morning (6–12)'
                          : slot === 'afternoon'
                            ? 'Afternoon (12–5)'
                            : 'Evening (5–9)';
                      return (
                        <button
                          key={slot}
                          type="button"
                          aria-pressed={active}
                          onClick={() => updateDayEntry(entry.dayOfWeek, {[slot]: !active})}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer transition-colors ${
                            active
                              ? 'bg-terracotta text-white border-terracotta'
                              : 'bg-surface text-ink-secondary border-border-subtle hover:border-terracotta/60'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:pl-24">
                  <span className="text-[11px] text-ink-secondary">Optional exact hours:</span>
                  <input
                    type="time"
                    aria-label={`${DAY_FULL_LABELS[entry.dayOfWeek]} custom start time`}
                    value={entry.customStartTime || ''}
                    onChange={(e) =>
                      updateDayEntry(entry.dayOfWeek, {
                        customStartTime: e.target.value || null,
                      })
                    }
                    className="px-2 py-1 text-xs rounded-md border border-border-subtle bg-surface text-ink-primary"
                  />
                  <span className="text-[11px] text-ink-secondary">to</span>
                  <input
                    type="time"
                    aria-label={`${DAY_FULL_LABELS[entry.dayOfWeek]} custom end time`}
                    value={entry.customEndTime || ''}
                    onChange={(e) =>
                      updateDayEntry(entry.dayOfWeek, {
                        customEndTime: e.target.value || null,
                      })
                    }
                    className="px-2 py-1 text-xs rounded-md border border-border-subtle bg-surface text-ink-primary"
                  />
                  {(entry.customStartTime || entry.customEndTime) && (
                    <button
                      type="button"
                      onClick={() =>
                        updateDayEntry(entry.dayOfWeek, {
                          customStartTime: null,
                          customEndTime: null,
                        })
                      }
                      className="text-[11px] text-ink-secondary underline cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary mb-1">
            Preferred Frequency {required && <span className="text-[#991B1B]">*</span>}
          </label>
          <select
            value={value.preferredFrequency || ''}
            onChange={(e) =>
              onChange({
                ...value,
                preferredFrequency: (e.target.value || null) as VolunteerFrequency | null,
              })
            }
            className="w-full px-3 py-2 text-xs rounded-lg border border-border-subtle bg-surface text-ink-primary"
          >
            <option value="">Select weekly frequency…</option>
            {VOLUNTEER_FREQUENCIES.map((freq) => (
              <option key={freq} value={freq}>
                {VOLUNTEER_FREQUENCY_LABELS[freq]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary mb-1">
            Preferred Commitment {required && <span className="text-[#991B1B]">*</span>}
          </label>
          <select
            value={value.preferredCommitment || ''}
            onChange={(e) =>
              onChange({
                ...value,
                preferredCommitment: (e.target.value || null) as VolunteerCommitment | null,
              })
            }
            className="w-full px-3 py-2 text-xs rounded-lg border border-border-subtle bg-surface text-ink-primary"
          >
            <option value="">Select commitment style…</option>
            {VOLUNTEER_COMMITMENTS.map((c) => (
              <option key={c} value={c}>
                {VOLUNTEER_COMMITMENT_LABELS[c]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary mb-1">
            Availability Validity
          </label>
          <select
            value={value.validityType || 'current'}
            onChange={(e) => {
              const vt = e.target.value as AvailabilityValidityType;
              onChange({
                ...value,
                validityType: vt,
                availableUntilDate: vt === 'until_date' ? value.availableUntilDate || '' : null,
              });
            }}
            className="w-full px-3 py-2 text-xs rounded-lg border border-border-subtle bg-surface text-ink-primary"
          >
            {AVAILABILITY_VALIDITY_TYPES.map((vt) => (
              <option key={vt} value={vt}>
                {AVAILABILITY_VALIDITY_LABELS[vt]}
              </option>
            ))}
          </select>
        </div>

        {value.validityType === 'until_date' && (
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary mb-1">
              Available Until <span className="text-[#991B1B]">*</span>
            </label>
            <input
              type="date"
              value={
                value.availableUntilDate
                  ? String(value.availableUntilDate).slice(0, 10)
                  : ''
              }
              onChange={(e) =>
                onChange({...value, availableUntilDate: e.target.value || null})
              }
              className="w-full px-3 py-2 text-xs rounded-lg border border-border-subtle bg-surface text-ink-primary"
            />
          </div>
        )}
      </div>

      <div>
        <label className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary mb-1">
          Optional Routine / Schedule Note
        </label>
        <input
          type="text"
          maxLength={400}
          placeholder="e.g., College ends at 3 PM on weekdays; flexible during semester breaks"
          value={value.routineNote || ''}
          onChange={(e) => onChange({...value, routineNote: e.target.value})}
          className="w-full px-3 py-2 text-xs rounded-lg border border-border-subtle bg-surface text-ink-primary"
        />
      </div>
    </div>
  );
}
