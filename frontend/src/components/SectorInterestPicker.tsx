import React from 'react';
import {Check} from 'lucide-react';
import {VOLUNTEERING_SECTORS, type VolunteeringSector} from '../utils/volunteeringSectors';

interface SectorInterestPickerProps {
  selected: string[];
  onChange: (next: VolunteeringSector[]) => void;
  label?: string;
  helperText?: string;
  disabled?: boolean;
  compact?: boolean;
}

export const SectorInterestPicker: React.FC<SectorInterestPickerProps> = ({
  selected,
  onChange,
  label = 'Select Your Volunteering Interests',
  helperText = 'Choose the sectors you care about to receive relevant event alerts.',
  disabled = false,
  compact = false,
}) => {
  const selectedSet = new Set(selected);

  const toggle = (sector: VolunteeringSector) => {
    if (disabled) return;
    if (selectedSet.has(sector)) {
      onChange(VOLUNTEERING_SECTORS.filter((s) => s !== sector && selectedSet.has(s)));
    } else {
      const next = new Set(selectedSet);
      next.add(sector);
      onChange(VOLUNTEERING_SECTORS.filter((s) => next.has(s)));
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label className="text-xs font-semibold uppercase tracking-wide text-[#4D524C]">
          {label}
        </label>
        <span className="text-xs text-[#6B7069]">{selected.length} selected</span>
      </div>
      {helperText && <p className="text-xs text-[#61665F]">{helperText}</p>}
      <div
        className={`flex flex-wrap gap-2 ${compact ? 'pt-0.5' : 'pt-1'}`}
        role="group"
        aria-label={label}
      >
        {VOLUNTEERING_SECTORS.map((sector) => {
          const isSelected = selectedSet.has(sector);
          return (
            <button
              key={sector}
              type="button"
              disabled={disabled}
              aria-pressed={isSelected}
              onClick={() => toggle(sector)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                isSelected
                  ? 'border-[#2E5D46] bg-[#2E5D46] text-white shadow-sm'
                  : 'border-[#D8D8D0] bg-white text-[#2F342E] hover:border-[#2E5D46]/60 hover:bg-[#F3F7F4]'
              } disabled:cursor-not-allowed disabled:opacity-60`}
            >
              {isSelected && <Check className="h-3.5 w-3.5" />}
              <span>{sector}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
