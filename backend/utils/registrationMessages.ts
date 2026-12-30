export type RegistrationNoticeCode =
  | 'SUBMITTED'
  | 'WAITLISTED'
  | 'WAITLIST_AVAILABLE'
  | 'WAITLIST_FULL'
  | 'EVENT_FULL'
  | 'APPLICATIONS_CLOSED'
  | 'DUPLICATE'
  | 'APPLICATIONS_NOT_OPEN'
  | 'EVENT_CANCELLED'
  | 'NOT_ELIGIBLE'
  | 'ALREADY_CONFIRMED';

export type RegistrationNoticeTone = 'success' | 'info' | 'warning' | 'neutral' | 'error';

export interface RegistrationNotice {
  code: RegistrationNoticeCode;
  tone: RegistrationNoticeTone;
  title: string;
  message: string;
  eventTitle: string;
  ngoName: string;
  waitlistAvailable: boolean;
  canRegister: boolean;
  actionLabel: string;
  exploreLink: string;
  deadlineDisplay?: string | null;
}

export interface BuildRegistrationNoticeInput {
  code: RegistrationNoticeCode;
  eventTitle?: string | null;
  ngoName?: string | null;
  customMessage?: string | null;
  waitlistAvailable?: boolean;
  deadlineDisplay?: string | null;
}

export function buildRegistrationNotice(input: BuildRegistrationNoticeInput): RegistrationNotice {
  const eventTitle = (input.eventTitle || 'this volunteering event').trim();
  const ngoName = (input.ngoName || 'the organizing NGO').trim();
  const waitlistAvailable = Boolean(input.waitlistAvailable);
  const exploreLink = '/dashboard?tab=discover';

  switch (input.code) {
    case 'EVENT_FULL':
      return {
        code: 'EVENT_FULL',
        tone: 'info',
        title: 'Thank You for Your Interest!',
        message: `Thank you for your interest in volunteering for ${eventTitle}, organized by ${ngoName}. We truly appreciate your willingness to contribute your time and support this cause. Unfortunately, all available volunteer slots have now been filled, so registrations for this event are currently closed. We encourage you to explore other upcoming volunteering opportunities on Volunteerly and look forward to seeing you at a future event!`,
        eventTitle,
        ngoName,
        waitlistAvailable: false,
        canRegister: false,
        actionLabel: 'Explore Other Events',
        exploreLink,
        deadlineDisplay: input.deadlineDisplay || null,
      };

    case 'APPLICATIONS_CLOSED':
      return {
        code: 'APPLICATIONS_CLOSED',
        tone: 'neutral',
        title: 'Registration Closed',
        message: `Thank you for your interest in volunteering for ${eventTitle}, organized by ${ngoName}. Unfortunately, the registration deadline for this event has now passed, and applications are officially closed. We truly appreciate your enthusiasm to make a difference. Please check out other upcoming volunteering opportunities on Volunteerly, and we hope to welcome you to a future event!`,
        eventTitle,
        ngoName,
        waitlistAvailable: false,
        canRegister: false,
        actionLabel: 'Explore Other Events',
        exploreLink,
        deadlineDisplay: input.deadlineDisplay || null,
      };

    case 'WAITLIST_AVAILABLE':
      return {
        code: 'WAITLIST_AVAILABLE',
        tone: 'warning',
        title: 'Volunteer Slots Full — Waitlist Open',
        message: `All primary volunteer slots for ${eventTitle}, organized by ${ngoName}, are currently filled. However, the waitlist is open! You may join the waitlist to be automatically considered if a confirmed volunteer withdraws or additional slots open up.`,
        eventTitle,
        ngoName,
        waitlistAvailable: true,
        canRegister: true,
        actionLabel: 'Join Waitlist',
        exploreLink,
        deadlineDisplay: input.deadlineDisplay || null,
      };

    case 'WAITLIST_FULL':
      return {
        code: 'WAITLIST_FULL',
        tone: 'info',
        title: 'Thank You for Your Interest!',
        message: `Thank you for your interest in volunteering for ${eventTitle}, organized by ${ngoName}. Both the primary volunteer slots and the waitlist capacity have now been filled, so we are unable to accept additional applications for this event. Please explore other upcoming volunteering opportunities on Volunteerly!`,
        eventTitle,
        ngoName,
        waitlistAvailable: false,
        canRegister: false,
        actionLabel: 'Explore Other Events',
        exploreLink,
        deadlineDisplay: input.deadlineDisplay || null,
      };

    case 'WAITLISTED':
      return {
        code: 'WAITLISTED',
        tone: 'warning',
        title: 'Added to the Waitlist',
        message:
          input.customMessage ||
          `You have been added to the waitlist for ${eventTitle}, organized by ${ngoName}. We will notify you immediately if a slot opens up or when the NGO updates your application status.`,
        eventTitle,
        ngoName,
        waitlistAvailable: true,
        canRegister: false,
        actionLabel: 'View My Applications',
        exploreLink: '/dashboard?tab=my-events',
        deadlineDisplay: input.deadlineDisplay || null,
      };

    case 'SUBMITTED':
      return {
        code: 'SUBMITTED',
        tone: 'success',
        title: 'Application Submitted!',
        message:
          input.customMessage ||
          `Your volunteer application for ${eventTitle}, organized by ${ngoName}, has been submitted successfully. We will notify you as soon as the organizing team reviews your registration.`,
        eventTitle,
        ngoName,
        waitlistAvailable: false,
        canRegister: false,
        actionLabel: 'View My Applications',
        exploreLink: '/dashboard?tab=my-events',
        deadlineDisplay: input.deadlineDisplay || null,
      };

    case 'DUPLICATE':
    case 'ALREADY_CONFIRMED':
      return {
        code: input.code,
        tone: 'info',
        title: 'Already Registered',
        message:
          input.customMessage ||
          `You already have an active registration for ${eventTitle}, organized by ${ngoName}. You can track your application status, tasks, and updates from My Applications.`,
        eventTitle,
        ngoName,
        waitlistAvailable: false,
        canRegister: false,
        actionLabel: 'View My Applications',
        exploreLink: '/dashboard?tab=my-events',
        deadlineDisplay: input.deadlineDisplay || null,
      };

    case 'APPLICATIONS_NOT_OPEN':
      return {
        code: 'APPLICATIONS_NOT_OPEN',
        tone: 'info',
        title: 'Applications Not Open Yet',
        message:
          input.customMessage ||
          `Applications for ${eventTitle}, organized by ${ngoName}, have not opened yet. Please check back once the registration window begins, or explore other active volunteering opportunities on Volunteerly.`,
        eventTitle,
        ngoName,
        waitlistAvailable: false,
        canRegister: false,
        actionLabel: 'Explore Other Events',
        exploreLink,
        deadlineDisplay: input.deadlineDisplay || null,
      };

    case 'EVENT_CANCELLED':
      return {
        code: 'EVENT_CANCELLED',
        tone: 'error',
        title: 'Event Cancelled',
        message:
          input.customMessage ||
          `Unfortunately, ${eventTitle}, organized by ${ngoName}, has been cancelled and is no longer accepting applications. We apologize for any inconvenience and encourage you to explore other upcoming opportunities on Volunteerly.`,
        eventTitle,
        ngoName,
        waitlistAvailable: false,
        canRegister: false,
        actionLabel: 'Explore Other Events',
        exploreLink,
        deadlineDisplay: input.deadlineDisplay || null,
      };

    case 'NOT_ELIGIBLE':
    default:
      return {
        code: 'NOT_ELIGIBLE',
        tone: 'error',
        title: 'Unable to Register',
        message:
          input.customMessage ||
          `Your account is not currently eligible to register for ${eventTitle}, organized by ${ngoName}. Please ensure your student profile and required verification documents are up to date, or contact support for assistance.`,
        eventTitle,
        ngoName,
        waitlistAvailable: false,
        canRegister: false,
        actionLabel: 'Review My Profile',
        exploreLink: '/dashboard?tab=profile',
        deadlineDisplay: input.deadlineDisplay || null,
      };
  }
}
