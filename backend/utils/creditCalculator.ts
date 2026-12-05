import type {
  AttendanceStatus,
  AttendanceVerificationStatus,
} from '../models/Attendance.ts';
import type {CreditAwardMode} from '../models/Event.ts';

export interface CreditCalculationInput {
  creditAwardMode: CreditAwardMode;
  creditsOffered: number;
  maxCreditsPerEvent: number;
  attendanceStatus: AttendanceStatus;
  hoursServed: number;
  verificationStatus: AttendanceVerificationStatus;
}

export interface CreditCalculationOutput {
  eligible: boolean;
  credits: number;
  uncappedCredits: number;
  capped: boolean;
  ruleApplied: string;
  reason: string;
}

export function roundCredits(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateVolunteerCredits(
  input: CreditCalculationInput
): CreditCalculationOutput {
  const {
    creditAwardMode,
    creditsOffered,
    maxCreditsPerEvent,
    attendanceStatus,
    hoursServed,
    verificationStatus,
  } = input;

  if (attendanceStatus !== 'present') {
    return {
      eligible: false,
      credits: 0,
      uncappedCredits: 0,
      capped: false,
      ruleApplied: `${creditAwardMode}: ineligible_status_${attendanceStatus}`,
      reason: `No volunteer credits awarded because attendance status is '${attendanceStatus}'.`,
    };
  }

  if (verificationStatus !== 'verified') {
    return {
      eligible: false,
      credits: 0,
      uncappedCredits: 0,
      capped: false,
      ruleApplied: `${creditAwardMode}: awaiting_verification`,
      reason: 'Attendance must be verified by the organizing NGO before credits are issued.',
    };
  }

  if (
    !Number.isFinite(creditsOffered) ||
    creditsOffered <= 0 ||
    !Number.isFinite(maxCreditsPerEvent) ||
    maxCreditsPerEvent <= 0
  ) {
    return {
      eligible: false,
      credits: 0,
      uncappedCredits: 0,
      capped: false,
      ruleApplied: `${creditAwardMode}: invalid_event_credit_config`,
      reason: 'Event credit configuration must contain positive finite values.',
    };
  }

  if (creditAwardMode === 'per_event') {
    const uncappedCredits = roundCredits(creditsOffered);
    const cap = roundCredits(maxCreditsPerEvent);
    const credits = roundCredits(Math.min(uncappedCredits, cap));
    const capped = uncappedCredits > cap;

    return {
      eligible: credits > 0,
      credits,
      uncappedCredits,
      capped,
      ruleApplied: `per_event: min(${uncappedCredits}, cap=${cap})`,
      reason: capped
        ? `Fixed event completion award (${uncappedCredits}) capped at maximum ${cap} credits.`
        : `Fixed event completion award of ${credits} credits.`,
    };
  }

  if (creditAwardMode === 'per_hour') {
    if (!Number.isFinite(hoursServed) || hoursServed <= 0) {
      return {
        eligible: false,
        credits: 0,
        uncappedCredits: 0,
        capped: false,
        ruleApplied: 'per_hour: zero_hours_served',
        reason: 'Hours served must be greater than 0 to award per-hour credits.',
      };
    }

    const cleanHours = roundCredits(hoursServed);
    const rate = roundCredits(creditsOffered);
    const cap = roundCredits(maxCreditsPerEvent);
    const uncappedCredits = roundCredits(cleanHours * rate);
    const credits = roundCredits(Math.min(uncappedCredits, cap));
    const capped = uncappedCredits > cap;

    return {
      eligible: credits > 0,
      credits,
      uncappedCredits,
      capped,
      ruleApplied: `per_hour: min(${cleanHours}h * ${rate}/hr=${uncappedCredits}, cap=${cap})`,
      reason: capped
        ? `Hourly calculation (${cleanHours} hrs × ${rate}/hr = ${uncappedCredits}) capped at maximum ${cap} credits.`
        : `Hourly calculation (${cleanHours} hrs × ${rate}/hr) awarded ${credits} credits.`,
    };
  }

  return {
    eligible: false,
    credits: 0,
    uncappedCredits: 0,
    capped: false,
    ruleApplied: 'unsupported_credit_mode',
    reason: 'Unsupported credit award mode.',
  };
}
