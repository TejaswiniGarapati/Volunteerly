import React from 'react';
import {Check, GraduationCap} from 'lucide-react';
import {
  TEACHING_CLASS_GROUPS,
  TEACHING_EXPERIENCE_LEVELS,
  TEACHING_LANGUAGES,
  TEACHING_SUBJECTS,
  type TeachingExperienceLevel,
  type TeachingPreferencesDto,
} from '../utils/volunteeringSectors';

export const EMPTY_TEACHING_PREFERENCES: TeachingPreferencesDto = {
  subjects: [],
  otherSubjectDescription: '',
  classGroups: [],
  experienceLevel: null,
  preferredLanguages: [],
  otherLanguageDescription: '',
  additionalDetails: '',
  selfDeclared: true,
};

interface TeachingPreferencesFieldsProps {
  value: TeachingPreferencesDto;
  onChange: (next: TeachingPreferencesDto) => void;
  disabled?: boolean;
  required?: boolean;
}

export const TeachingPreferencesFields: React.FC<TeachingPreferencesFieldsProps> = ({
  value,
  onChange,
  disabled = false,
  required = true,
}) => {
  const toggleArrayItem = (
    field: 'subjects' | 'classGroups' | 'preferredLanguages',
    item: string
  ) => {
    if (disabled) return;
    const current = value[field] || [];
    const next = current.includes(item)
      ? current.filter((x) => x !== item)
      : [...current, item];
    onChange({...value, [field]: next});
  };

  return (
    <div className="rounded-xl border border-[#2E5D46]/30 bg-[#F3F7F4]/70 p-4 space-y-4">
      <div className="flex items-start gap-2.5">
        <GraduationCap className="h-5 w-5 text-[#2E5D46] mt-0.5 shrink-0" />
        <div>
          <h4 className="text-sm font-semibold text-[#1F241E]">
            Education Teaching Preferences {required && <span className="text-[#991B1B]">*</span>}
          </h4>
          <p className="text-xs text-[#555B54] mt-0.5">
            Required because you selected Education. Beginners are welcome — experience is used only for matching and suitability review. These details are self-declared and are never shown as verified credentials.
          </p>
        </div>
      </div>

      {/* Subjects */}
      <div className="space-y-1.5">
        <label className="block text-xs font-semibold text-[#2F342E]">
          A. Subjects you can teach {required && '*'}
        </label>
        <div className="flex flex-wrap gap-1.5">
          {TEACHING_SUBJECTS.map((subj) => {
            const active = (value.subjects || []).includes(subj);
            return (
              <button
                key={subj}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => toggleArrayItem('subjects', subj)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'border-[#2E5D46] bg-[#2E5D46] text-white'
                    : 'border-[#D8D8D0] bg-white text-[#2F342E] hover:border-[#2E5D46]/60'
                }`}
              >
                {active && <Check className="h-3 w-3" />}
                {subj}
              </button>
            );
          })}
        </div>
        {(value.subjects || []).includes('Other') && (
          <input
            type="text"
            maxLength={160}
            value={value.otherSubjectDescription || ''}
            onChange={(e) => onChange({...value, otherSubjectDescription: e.target.value})}
            placeholder="Specify the other subject you can teach *"
            className="mt-1.5 w-full rounded-lg border border-[#D8D8D0] bg-white px-3 py-1.5 text-xs focus:outline-none focus:border-[#2E5D46]"
          />
        )}
      </div>

      {/* Class / Age groups */}
      <div className="space-y-1.5">
        <label className="block text-xs font-semibold text-[#2F342E]">
          B. Classes or age groups you can teach {required && '*'}
        </label>
        <div className="flex flex-wrap gap-1.5">
          {TEACHING_CLASS_GROUPS.map((grp) => {
            const active = (value.classGroups || []).includes(grp);
            return (
              <button
                key={grp}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => toggleArrayItem('classGroups', grp)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'border-[#2E5D46] bg-[#2E5D46] text-white'
                    : 'border-[#D8D8D0] bg-white text-[#2F342E] hover:border-[#2E5D46]/60'
                }`}
              >
                {active && <Check className="h-3 w-3" />}
                {grp}
              </button>
            );
          })}
        </div>
      </div>

      {/* Teaching experience */}
      <div className="space-y-1.5">
        <label className="block text-xs font-semibold text-[#2F342E]">
          C. Teaching experience (self-declared) {required && '*'}
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {TEACHING_EXPERIENCE_LEVELS.map((opt) => {
            const active = value.experienceLevel === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() =>
                  onChange({
                    ...value,
                    experienceLevel: opt.value as TeachingExperienceLevel,
                  })
                }
                className={`rounded-lg border px-3 py-2 text-left text-xs font-medium transition ${
                  active
                    ? 'border-[#2E5D46] bg-[#2E5D46] text-white'
                    : 'border-[#D8D8D0] bg-white text-[#2F342E] hover:border-[#2E5D46]/60'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Preferred languages */}
      <div className="space-y-1.5">
        <label className="block text-xs font-semibold text-[#2F342E]">
          D. Preferred teaching languages {required && '*'}
        </label>
        <div className="flex flex-wrap gap-1.5">
          {TEACHING_LANGUAGES.map((lang) => {
            const active = (value.preferredLanguages || []).includes(lang);
            return (
              <button
                key={lang}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => toggleArrayItem('preferredLanguages', lang)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'border-[#2E5D46] bg-[#2E5D46] text-white'
                    : 'border-[#D8D8D0] bg-white text-[#2F342E] hover:border-[#2E5D46]/60'
                }`}
              >
                {active && <Check className="h-3 w-3" />}
                {lang}
              </button>
            );
          })}
        </div>
        {(value.preferredLanguages || []).includes('Other') && (
          <input
            type="text"
            maxLength={120}
            value={value.otherLanguageDescription || ''}
            onChange={(e) => onChange({...value, otherLanguageDescription: e.target.value})}
            placeholder="Specify other teaching language *"
            className="mt-1.5 w-full rounded-lg border border-[#D8D8D0] bg-white px-3 py-1.5 text-xs focus:outline-none focus:border-[#2E5D46]"
          />
        )}
      </div>

      {/* Additional details */}
      <div className="space-y-1">
        <label className="block text-xs font-semibold text-[#2F342E]">
          E. Additional teaching details (optional)
        </label>
        <textarea
          rows={2}
          maxLength={1000}
          value={value.additionalDetails || ''}
          onChange={(e) => onChange({...value, additionalDetails: e.target.value})}
          placeholder="Mention tutoring background, subjects you feel confident in, or relevant certifications."
          className="w-full rounded-lg border border-[#D8D8D0] bg-white px-3 py-2 text-xs focus:outline-none focus:border-[#2E5D46]"
        />
      </div>
    </div>
  );
};
