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
  minSelected?: number;
  maxSelected?: number;
  otherDescription?: string;
  onOtherDescriptionChange?: (val: string) => void;
  required?: boolean;
}

export const SectorInterestPicker: React.FC<SectorInterestPickerProps> = ({
  selected,
  onChange,
  label = 'Select Your Volunteering Sectors',
  helperText = 'Choose 1 to 4 sectors you care about to receive relevant event and programme alerts.',
  disabled = false,
  compact = false,
  minSelected,
  maxSelected,
  otherDescription = '',
  onOtherDescriptionChange,
  required = false,
}) => {
  const selectedSet = new Set(selected);
  const atMax = typeof maxSelected === 'number' && selected.length >= maxSelected;
  const belowMin = typeof minSelected === 'number' && selected.length < minSelected;

  const toggle = (sector: VolunteeringSector) => {
    if (disabled) return;
    if (selectedSet.has(sector)) {
      onChange(VOLUNTEERING_SECTORS.filter((s) => s !== sector && selectedSet.has(s)));
    } else {
      if (atMax) return;
      const next = new Set(selectedSet);
      next.add(sector);
      onChange(VOLUNTEERING_SECTORS.filter((s) => next.has(s)));
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label className="text-xs font-semibold uppercase tracking-wide text-[#4D524C]">
          {label} {required && <span className="text-[#991B1B]">*</span>}
        </label>
        <span
          className={`text-xs font-medium ${
            belowMin ? 'text-[#92400E]' : atMax ? 'text-[#2E5D46]' : 'text-[#6B7069]'
          }`}
        >
          {selected.length}
          {typeof maxSelected === 'number' ? ` / ${maxSelected}` : ''} selected
          {typeof minSelected === 'number' ? ` (min ${minSelected}, max ${maxSelected ?? 11})` : ''}
        </span>
      </div>
      {helperText && <p className="text-xs text-[#61665F]">{helperText}</p>}
      <div
        className={`flex flex-wrap gap-2 ${compact ? 'pt-0.5' : 'pt-1'}`}
        role="group"
        aria-label={label}
      >
        {VOLUNTEERING_SECTORS.map((sector) => {
          const isSelected = selectedSet.has(sector);
          const isDisabled = disabled || (!isSelected && atMax);
          return (
            <button
              key={sector}
              type="button"
              disabled={isDisabled}
              aria-pressed={isSelected}
              onClick={() => toggle(sector)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                isSelected
                  ? 'border-[#2E5D46] bg-[#2E5D46] text-white shadow-sm'
                  : 'border-[#D8D8D0] bg-white text-[#2F342E] hover:border-[#2E5D46]/60 hover:bg-[#F3F7F4]'
              } disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {isSelected && <Check className="h-3.5 w-3.5" />}
              <span>{sector}</span>
            </button>
          );
        })}
      </div>

      {atMax && (
        <p className="text-[11px] text-[#2E5D46]">
          Maximum of {maxSelected} sectors selected. Deselect one to pick another.
        </p>
      )}

      {selectedSet.has('Other') && onOtherDescriptionChange && (
        <div className="pt-1 space-y-1">
          <label className="block text-xs font-medium text-[#2F342E]">
            Describe &ldquo;Other&rdquo; sector *
          </label>
          <input
            type="text"
            required={required}
            maxLength={160}
            value={otherDescription}
            onChange={(e) => onOtherDescriptionChange(e.target.value)}
            placeholder="e.g., Road safety awareness, senior citizen support"
            className="w-full rounded-lg border border-[#D8D8D0] bg-white px-3 py-2 text-xs text-[#2F342E] focus:outline-none focus:border-[#2E5D46]"
          />
        </div>
      )}
    </div>
  );
};
