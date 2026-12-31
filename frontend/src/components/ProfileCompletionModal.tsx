import {type FormEvent, useEffect, useState} from 'react';
import {AlertCircle, CheckCircle2, X} from 'lucide-react';
import {
  fetchStudentPreferencesApi,
  updateStudentPreferencesApi,
} from '../services/api';
import {
  type TeachingPreferencesDto,
  type VolunteeringSector,
} from '../utils/volunteeringSectors';
import {
  EMPTY_WEEKLY_AVAILABILITY,
  validateWeeklyAvailabilityClient,
  type ProfileCompletionDto,
  type WeeklyAvailabilityDto,
} from '../utils/volunteerAvailability';
import {SectorInterestPicker} from './SectorInterestPicker';
import {
  EMPTY_TEACHING_PREFERENCES,
  TeachingPreferencesFields,
} from './TeachingPreferencesFields';
import {WeeklyAvailabilityEditor} from './WeeklyAvailabilityEditor';

interface ProfileCompletionModalProps {
  token: string | null;
  isOpen: boolean;
  initialCompletion?: ProfileCompletionDto | null;
  educationClassificationLabel?: string | null;
  onClose: () => void;
  onCompleted: (completion: ProfileCompletionDto) => void;
}

export function ProfileCompletionModal({
  token,
  isOpen,
  initialCompletion,
  educationClassificationLabel,
  onClose,
  onCompleted,
}: ProfileCompletionModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [interestedSectors, setInterestedSectors] = useState<VolunteeringSector[]>([]);
  const [sectorOtherDescription, setSectorOtherDescription] = useState('');
  const [teachingPreferences, setTeachingPreferences] = useState<TeachingPreferencesDto>({
    ...EMPTY_TEACHING_PREFERENCES,
  });
  const [weeklyAvailability, setWeeklyAvailability] = useState<WeeklyAvailabilityDto>({
    ...EMPTY_WEEKLY_AVAILABILITY,
    days: [],
  });

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoading(true);
    setError(null);
    fetchStudentPreferencesApi(token)
      .then((res) => {
        if (!active) return;
        const p = res.preferences;
        setInterestedSectors((p.interestedSectors || []) as VolunteeringSector[]);
        setSectorOtherDescription(p.sectorOtherDescription || '');
        if (p.teachingPreferences) {
          setTeachingPreferences({
            subjects: p.teachingPreferences.subjects || [],
            otherSubjectDescription: p.teachingPreferences.otherSubjectDescription || '',
            classGroups: p.teachingPreferences.classGroups || [],
            experienceLevel: p.teachingPreferences.experienceLevel || null,
            preferredLanguages: p.teachingPreferences.preferredLanguages || [],
            otherLanguageDescription: p.teachingPreferences.otherLanguageDescription || '',
            additionalDetails: p.teachingPreferences.additionalDetails || '',
            selfDeclared: true,
          });
        }
        if (p.weeklyAvailability) {
          setWeeklyAvailability({
            configured: Boolean(p.weeklyAvailability.configured),
            days: p.weeklyAvailability.days || [],
            preferredFrequency: p.weeklyAvailability.preferredFrequency || null,
            preferredCommitment: p.weeklyAvailability.preferredCommitment || null,
            validityType: p.weeklyAvailability.validityType || 'current',
            availableUntilDate: p.weeklyAvailability.availableUntilDate || null,
            routineNote: p.weeklyAvailability.routineNote || '',
          });
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load your preferences.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, token]);

  if (!isOpen) return null;

  const hasEducation = interestedSectors.includes('Education');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (interestedSectors.length < 1 || interestedSectors.length > 4) {
      setError('Please select between 1 and 4 volunteering sectors.');
      return;
    }
    if (interestedSectors.includes('Other') && sectorOtherDescription.trim().length < 3) {
      setError('Please briefly describe the "Other" volunteering sector (at least 3 characters).');
      return;
    }
    if (hasEducation) {
      if (!teachingPreferences.subjects?.length) {
        setError('Please select at least one subject you are willing to teach.');
        return;
      }
      if (!teachingPreferences.classGroups?.length) {
        setError('Please select at least one class or age group.');
        return;
      }
      if (!teachingPreferences.experienceLevel) {
        setError('Please choose your teaching experience level (beginners are welcome!).');
        return;
      }
      if (!teachingPreferences.preferredLanguages?.length) {
        setError('Please select at least one preferred teaching language.');
        return;
      }
    }

    const availErr = validateWeeklyAvailabilityClient(weeklyAvailability, true);
    if (availErr) {
      setError(availErr);
      return;
    }

    setSaving(true);
    try {
      const res = await updateStudentPreferencesApi(token, {
        interestedSectors,
        sectorOtherDescription: interestedSectors.includes('Other')
          ? sectorOtherDescription.trim()
          : null,
        ...(hasEducation ? {teachingPreferences} : {}),
        weeklyAvailability: {
          ...weeklyAvailability,
          configured: true,
        },
      });
      const nextCompletion: ProfileCompletionDto = res.profileCompletion || {
        missingSectorSelection: false,
        missingTeachingPreferences: false,
        missingAvailability: false,
        isComplete: true,
        canApplyToEvents: true,
        canApplyToRecurringProgrammes: true,
        missingReasons: [],
      };
      onCompleted(nextCompletion);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save your volunteering profile.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-completion-title"
    >
      <div className="bg-surface border border-border-subtle rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-border-subtle">
          <div>
            <div className="flex items-center gap-2 text-amber-800 text-xs font-semibold uppercase tracking-wide mb-1">
              <AlertCircle className="w-4 h-4 shrink-0" />
              Complete Your Volunteering Profile
            </div>
            <h2
              id="profile-completion-title"
              className="text-lg font-semibold text-ink-primary"
            >
              Tell us your interests &amp; weekly availability
            </h2>
            <p className="text-xs text-ink-secondary mt-1">
              {educationClassificationLabel ? `Account type: ${educationClassificationLabel}. ` : ''}
              This takes 1 minute and helps Volunteerly match you with relevant events and ongoing programmes. You can update these anytime.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Remind me later and keep browsing profile"
            className="p-1.5 rounded-lg text-ink-secondary hover:bg-canvas hover:text-ink-primary cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {loading ? (
            <div className="py-12 text-center text-sm text-ink-secondary">
              Loading your saved preferences…
            </div>
          ) : (
            <>
              {initialCompletion && initialCompletion.missingReasons.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 space-y-1">
                  <p className="font-semibold">Still needed before applying to new opportunities:</p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {initialCompletion.missingReasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
                  {error}
                </div>
              )}

              {/* Step 1: Sectors */}
              <div className="rounded-xl border border-border-subtle bg-canvas/60 p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-ink-primary">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-sage text-white text-[11px]">
                    1
                  </span>
                  Volunteering Interest Sectors (Required: 1–4)
                </div>
                <SectorInterestPicker
                  selected={interestedSectors}
                  onChange={setInterestedSectors}
                  label="Select your preferred sectors"
                  helperText="Choose 1 to 4 causes you genuinely care about."
                  minSelected={1}
                  maxSelected={4}
                  required
                  otherDescription={sectorOtherDescription}
                  onOtherDescriptionChange={setSectorOtherDescription}
                />
                {hasEducation && (
                  <div className="pt-2 border-t border-border-subtle">
                    <TeachingPreferencesFields
                      value={teachingPreferences}
                      onChange={setTeachingPreferences}
                      required
                    />
                  </div>
                )}
              </div>

              {/* Step 2: Weekly Availability */}
              <div className="rounded-xl border border-border-subtle bg-canvas/60 p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-ink-primary">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-sage text-white text-[11px]">
                    2
                  </span>
                  My Volunteering Availability (Required for recurring programmes)
                </div>
                <WeeklyAvailabilityEditor
                  value={weeklyAvailability}
                  onChange={setWeeklyAvailability}
                  required
                />
              </div>
            </>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-border-subtle">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-border-subtle text-ink-secondary hover:bg-canvas cursor-pointer"
            >
              Finish later (keep profile access)
            </button>
            <button
              type="submit"
              disabled={loading || saving}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-sage text-white hover:bg-sage/90 disabled:opacity-60 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {saving ? 'Saving…' : 'Save Interests & Availability'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
