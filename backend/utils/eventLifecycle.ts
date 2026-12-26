import type {CreditAwardMode, EventStatus} from '../models/Event.ts';
import type {RegistrationStatus} from '../models/Registration.ts';

export const ALLOWED_EVENT_TRANSITIONS: Record<EventStatus, readonly EventStatus[]> = {
  draft: ['published', 'cancelled'],
  published: ['ongoing', 'completed', 'cancelled'],
  ongoing: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

export const ALLOWED_REGISTRATION_TRANSITIONS: Record<
  RegistrationStatus,
  readonly RegistrationStatus[]
> = {
  pending: ['approved', 'waitlisted', 'rejected', 'cancelled'],
  waitlisted: ['pending', 'approved', 'rejected', 'cancelled'],
  approved: ['cancelled'],
  rejected: [],
  cancelled: ['pending', 'waitlisted'],
};

export const APPROVED_REGISTRATION_STATUSES = ['approved', 'registered'] as const;
export const ACTIVE_REGISTRATION_STATUSES = [
  'pending',
  'waitlisted',
  'approved',
  'registered',
] as const;

export function normalizeRegistrationStatus(status: string): RegistrationStatus {
  if (status === 'registered') return 'approved';
  if (
    status === 'pending' ||
    status === 'waitlisted' ||
    status === 'approved' ||
    status === 'rejected' ||
    status === 'cancelled'
  ) {
    return status;
  }
  return 'pending';
}

export function isApprovedRegistrationStatus(status: string | null | undefined): boolean {
  return status === 'approved' || status === 'registered';
}

function createValidationError(message: string, statusCode = 400): Error & {statusCode: number} {
  const err = new Error(message) as Error & {statusCode: number};
  err.statusCode = statusCode;
  return err;
}

export function canTransitionEventStatus(
  from: EventStatus,
  to: EventStatus
): boolean {
  return ALLOWED_EVENT_TRANSITIONS[from]?.includes(to) ?? false;
}

export function validateEventTransition(params: {
  currentStatus: EventStatus;
  nextStatus: EventStatus;
  cancellationReason?: string;
  startDate?: Date;
  endDate?: Date;
  now?: Date;
}): {valid: boolean; error?: string} {
  const {currentStatus, nextStatus, cancellationReason, startDate, endDate, now} = params;

  if (currentStatus === nextStatus) {
    return {
      valid: false,
      error: `Event is already in '${currentStatus}' status.`,
    };
  }

  if (currentStatus === 'completed' || currentStatus === 'cancelled') {
    return {
      valid: false,
      error: `Cannot transition event from terminal status '${currentStatus}' to '${nextStatus}'.`,
    };
  }

  if (!canTransitionEventStatus(currentStatus, nextStatus)) {
    return {
      valid: false,
      error: `Invalid event lifecycle transition from '${currentStatus}' to '${nextStatus}'.`,
    };
  }

  if (nextStatus === 'cancelled') {
    const trimmed = (cancellationReason || '').trim();
    if (trimmed.length < 5) {
      return {
        valid: false,
        error: 'A cancellation reason of at least 5 characters is required to cancel an event.',
      };
    }
  }

  if (nextStatus === 'published') {
    if (startDate && endDate && endDate.getTime() <= startDate.getTime()) {
      return {
        valid: false,
        error: 'Cannot publish an event whose end date is not after its start date.',
      };
    }
    if (endDate && now && endDate.getTime() <= now.getTime()) {
      return {
        valid: false,
        error: 'Cannot publish an event whose end date has already passed.',
      };
    }
  }

  return {valid: true};
}

export function assertValidEventTransition(params: {
  currentStatus: EventStatus;
  nextStatus: EventStatus;
  cancellationReason?: string;
  startDate?: Date;
  endDate?: Date;
  now?: Date;
}): void {
  const check = validateEventTransition(params);
  if (!check.valid) {
    throw createValidationError(check.error || 'Invalid event lifecycle transition.');
  }
}

export function validateEventCoreRules(params: {
  startDate: Date;
  endDate: Date;
  registrationDeadline: Date;
  maxVolunteers: number;
  registeredCount?: number;
  creditAwardMode: CreditAwardMode;
  creditsOffered: number;
  maxCreditsPerEvent: number;
}): {valid: boolean; error?: string} {
  const {
    startDate,
    endDate,
    registrationDeadline,
    maxVolunteers,
    registeredCount = 0,
    creditsOffered,
    maxCreditsPerEvent,
  } = params;

  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return {valid: false, error: 'Event start and end dates must be valid dates.'};
  }
  if (Number.isNaN(registrationDeadline.getTime())) {
    return {valid: false, error: 'Registration deadline must be a valid date.'};
  }
  if (endDate.getTime() <= startDate.getTime()) {
    return {valid: false, error: 'Event end date must be after the start date.'};
  }
  if (registrationDeadline.getTime() > endDate.getTime()) {
    return {
      valid: false,
      error: 'Registration deadline cannot be after the event end date.',
    };
  }
  if (!Number.isInteger(maxVolunteers) || maxVolunteers < 1 || maxVolunteers > 5000) {
    return {valid: false, error: 'maxVolunteers must be an integer between 1 and 5000.'};
  }
  if (registeredCount < 0 || registeredCount > maxVolunteers) {
    return {
      valid: false,
      error: `maxVolunteers (${maxVolunteers}) cannot be less than approved registeredCount (${registeredCount}).`,
    };
  }
  if (!Number.isFinite(creditsOffered) || creditsOffered < 1 || creditsOffered > 500) {
    return {valid: false, error: 'creditsOffered must be between 1 and 500.'};
  }
  if (
    !Number.isFinite(maxCreditsPerEvent) ||
    maxCreditsPerEvent < 1 ||
    maxCreditsPerEvent > 1000
  ) {
    return {valid: false, error: 'maxCreditsPerEvent must be between 1 and 1000.'};
  }
  if (maxCreditsPerEvent < creditsOffered) {
    return {
      valid: false,
      error: 'maxCreditsPerEvent cannot be less than creditsOffered.',
    };
  }

  return {valid: true};
}

export function canTransitionRegistrationStatus(
  from: RegistrationStatus,
  to: RegistrationStatus
): boolean {
  return ALLOWED_REGISTRATION_TRANSITIONS[from]?.includes(to) ?? false;
}

export function validateRegistrationTransition(params: {
  currentStatus: RegistrationStatus;
  nextStatus: RegistrationStatus;
  rejectionReason?: string;
}): {valid: boolean; error?: string} {
  const {currentStatus, nextStatus, rejectionReason} = params;

  if (currentStatus === nextStatus) {
    return {
      valid: false,
      error: `Registration is already in '${currentStatus}' status.`,
    };
  }

  if (!canTransitionRegistrationStatus(currentStatus, nextStatus)) {
    return {
      valid: false,
      error: `Invalid registration transition from '${currentStatus}' to '${nextStatus}'.`,
    };
  }

  if (nextStatus === 'rejected' && !(rejectionReason || '').trim()) {
    return {
      valid: false,
      error: 'A rejection reason is required when rejecting a registration.',
    };
  }

  return {valid: true};
}
