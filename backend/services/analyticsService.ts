import mongoose from 'mongoose';
import {Attendance} from '../models/Attendance.ts';
import {Certificate} from '../models/Certificate.ts';
import {CreditTransaction} from '../models/CreditTransaction.ts';
import {Event} from '../models/Event.ts';
import {EventFeedback} from '../models/EventFeedback.ts';
import {EventResponse} from '../models/EventResponse.ts';
import {ImpactReport} from '../models/ImpactReport.ts';
import {NgoProfile} from '../models/NgoProfile.ts';
import {Registration} from '../models/Registration.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {User} from '../models/User.ts';
import {syncStudentBadges} from './badgeService.ts';

function monthKey(dateInput: Date | string): string {
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function yearKey(dateInput: Date | string): string {
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return String(d.getUTCFullYear());
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseDateRange(query: {from?: string; to?: string}): {
  fromDate: Date | null;
  toDate: Date | null;
} {
  const fromDate = query.from ? new Date(query.from) : null;
  const toDate = query.to ? new Date(query.to) : null;
  return {
    fromDate: fromDate && !Number.isNaN(fromDate.getTime()) ? fromDate : null,
    toDate: toDate && !Number.isNaN(toDate.getTime()) ? toDate : null,
  };
}

function inDateRange(
  val: Date | string | null | undefined,
  from: Date | null,
  to: Date | null
): boolean {
  if (!from && !to) return true;
  if (!val) return false;
  const t = new Date(val).getTime();
  if (Number.isNaN(t)) return false;
  if (from && t < from.getTime()) return false;
  if (to && t > to.getTime()) return false;
  return true;
}

function normalizeRegStatus(status: string): string {
  return status === 'registered' ? 'approved' : status;
}

export async function buildStudentAnalytics(
  studentUserId: mongoose.Types.ObjectId | string,
  filters: {from?: string; to?: string; category?: string} = {}
) {
  const {fromDate, toDate} = parseDateRange(filters);
  const categoryFilter = (filters.category || '').trim().toLowerCase();

  const [registrations, attendances, credits, certificates, badgeSync] =
    await Promise.all([
      Registration.find({studentUserId}).lean(),
      Attendance.find({studentUserId}).lean(),
      CreditTransaction.find({studentUserId}).lean(),
      Certificate.find({studentUserId}).lean(),
      syncStudentBadges(studentUserId),
    ]);

  const eventIds = Array.from(
    new Set([
      ...registrations.map((r) => String(r.eventId)),
      ...attendances.map((a) => String(a.eventId)),
    ])
  );
  const events =
    eventIds.length > 0
      ? await Event.find({_id: {$in: eventIds}})
          .select('title category startDate status ngoUserId location isRemote')
          .lean()
      : [];
  const eventMap = new Map(events.map((e) => [String(e._id), e]));

  const filteredRegs = registrations.filter((r) => {
    const ev = eventMap.get(String(r.eventId));
    if (categoryFilter && String(ev?.category || '').toLowerCase() !== categoryFilter) {
      return false;
    }
    return inDateRange(r.registeredAt || r.createdAt, fromDate, toDate);
  });

  const regCounts = {
    submitted: filteredRegs.length,
    accepted: 0,
    rejected: 0,
    pending: 0,
    withdrawn: 0,
    waitlisted: 0,
  };
  for (const r of filteredRegs) {
    const s = normalizeRegStatus(String(r.status));
    if (s === 'approved') regCounts.accepted += 1;
    else if (s === 'rejected') regCounts.rejected += 1;
    else if (s === 'pending') regCounts.pending += 1;
    else if (s === 'cancelled') regCounts.withdrawn += 1;
    else if (s === 'waitlisted') regCounts.waitlisted += 1;
  }

  const reviewedTotal = regCounts.accepted + regCounts.rejected;
  const acceptanceRate =
    reviewedTotal > 0 ? round2((regCounts.accepted / reviewedTotal) * 100) : 0;

  const filteredAtt = attendances.filter((a) => {
    const ev = eventMap.get(String(a.eventId));
    if (categoryFilter && String(ev?.category || '').toLowerCase() !== categoryFilter) {
      return false;
    }
    return inDateRange(a.verifiedAt || a.markedAt || a.createdAt, fromDate, toDate);
  });

  let attendedVerified = 0;
  let attendedMarkedOnly = 0;
  let missed = 0;
  let excused = 0;
  let verifiedHours = 0;

  const monthlyMap = new Map<
    string,
    {month: string; hours: number; events: number; applications: number}
  >();
  const yearlyMap = new Map<string, {year: string; hours: number; events: number}>();
  const categoryMap = new Map<
    string,
    {category: string; events: number; hours: number; applications: number}
  >();

  for (const r of filteredRegs) {
    const ev = eventMap.get(String(r.eventId));
    const cat = ev?.category || 'General';
    const mk = monthKey(r.registeredAt || r.createdAt);
    const mEntry = monthlyMap.get(mk) || {month: mk, hours: 0, events: 0, applications: 0};
    mEntry.applications += 1;
    monthlyMap.set(mk, mEntry);

    const cEntry = categoryMap.get(cat) || {
      category: cat,
      events: 0,
      hours: 0,
      applications: 0,
    };
    cEntry.applications += 1;
    categoryMap.set(cat, cEntry);
  }

  for (const a of filteredAtt) {
    const ev = eventMap.get(String(a.eventId));
    const cat = ev?.category || 'General';
    if (a.status === 'present') {
      if (a.verificationStatus === 'verified') {
        attendedVerified += 1;
        const hrs = Math.max(0, Number(a.hoursServed || 0));
        verifiedHours += hrs;
        const refDate = a.verifiedAt || a.markedAt || a.createdAt;
        const mk = monthKey(refDate);
        const yk = yearKey(refDate);
        const mEntry = monthlyMap.get(mk) || {
          month: mk,
          hours: 0,
          events: 0,
          applications: 0,
        };
        mEntry.hours = round2(mEntry.hours + hrs);
        mEntry.events += 1;
        monthlyMap.set(mk, mEntry);

        const yEntry = yearlyMap.get(yk) || {year: yk, hours: 0, events: 0};
        yEntry.hours = round2(yEntry.hours + hrs);
        yEntry.events += 1;
        yearlyMap.set(yk, yEntry);

        const cEntry = categoryMap.get(cat) || {
          category: cat,
          events: 0,
          hours: 0,
          applications: 0,
        };
        cEntry.events += 1;
        cEntry.hours = round2(cEntry.hours + hrs);
        categoryMap.set(cat, cEntry);
      } else {
        attendedMarkedOnly += 1;
      }
    } else if (a.status === 'absent') {
      missed += 1;
    } else if (a.status === 'excused') {
      excused += 1;
    }
  }

  const attendanceDenom = attendedVerified + attendedMarkedOnly + missed;
  const attendancePercentage =
    attendanceDenom > 0
      ? round2(((attendedVerified + attendedMarkedOnly) / attendanceDenom) * 100)
      : 0;

  const netCredits = round2(credits.reduce((s, c) => s + Number(c.credits || 0), 0));
  const issuedCertificates = certificates.filter((c) => c.status === 'issued').length;
  const revokedCertificates = certificates.filter((c) => c.status === 'revoked').length;

  return {
    applications: {...regCounts, acceptanceRate},
    attendance: {
      attended: attendedVerified + attendedMarkedOnly,
      attendedVerified,
      attendedMarkedOnly,
      missed,
      excused,
      attendancePercentage,
      verifiedHours: round2(verifiedHours),
    },
    achievements: {
      netCredits: Math.max(0, netCredits),
      issuedCertificates,
      revokedCertificates,
      badgesEarned: badgeSync.awarded.length,
      badges: badgeSync.awarded,
      badgeProgress: badgeSync.progress,
    },
    monthlyTrends: Array.from(monthlyMap.values()).sort((a, b) =>
      a.month.localeCompare(b.month)
    ),
    yearlyTrends: Array.from(yearlyMap.values()).sort((a, b) =>
      a.year.localeCompare(b.year)
    ),
    categoryBreakdown: Array.from(categoryMap.values()).sort(
      (a, b) => b.hours - a.hours || b.applications - a.applications
    ),
  };
}

export async function buildNgoAnalytics(
  ngoUserId: mongoose.Types.ObjectId | string,
  filters: {
    from?: string;
    to?: string;
    category?: string;
    eventId?: string;
    status?: string;
  } = {}
) {
  const {fromDate, toDate} = parseDateRange(filters);
  const categoryFilter = (filters.category || '').trim().toLowerCase();
  const statusFilter = (filters.status || '').trim().toLowerCase();

  const eventQuery: Record<string, unknown> = {ngoUserId};
  if (filters.eventId && mongoose.isValidObjectId(filters.eventId)) {
    eventQuery._id = filters.eventId;
  }

  const allEvents = await Event.find(eventQuery).lean();
  const events = allEvents.filter((e) => {
    if (categoryFilter && String(e.category || '').toLowerCase() !== categoryFilter) {
      return false;
    }
    if (statusFilter && String(e.status || '').toLowerCase() !== statusFilter) {
      return false;
    }
    return inDateRange(e.startDate || e.createdAt, fromDate, toDate);
  });

  const eventIds = events.map((e) => e._id);

  const [registrations, attendances, declineResponses, feedbacks, impactReports] =
    eventIds.length > 0
      ? await Promise.all([
          Registration.find({eventId: {$in: eventIds}}).lean(),
          Attendance.find({eventId: {$in: eventIds}}).lean(),
          EventResponse.find({eventId: {$in: eventIds}, response: 'no'})
            .select('declineReason')
            .lean(),
          EventFeedback.find({
            eventId: {$in: eventIds},
            moderationStatus: 'published',
          }).lean(),
          ImpactReport.find({eventId: {$in: eventIds}}).lean(),
        ])
      : [[], [], [], [], []];

  const appCounts = {
    total: registrations.length,
    accepted: 0,
    rejected: 0,
    pending: 0,
    withdrawn: 0,
    waitlisted: 0,
  };
  const studentEventCounts = new Map<string, Set<string>>();

  for (const r of registrations) {
    const s = normalizeRegStatus(String(r.status));
    if (s === 'approved') {
      appCounts.accepted += 1;
      const sid = String(r.studentUserId);
      if (!studentEventCounts.has(sid)) studentEventCounts.set(sid, new Set());
      studentEventCounts.get(sid)!.add(String(r.eventId));
    } else if (s === 'rejected') appCounts.rejected += 1;
    else if (s === 'pending') appCounts.pending += 1;
    else if (s === 'cancelled') appCounts.withdrawn += 1;
    else if (s === 'waitlisted') appCounts.waitlisted += 1;
  }

  let returningVolunteers = 0;
  let firstTimeVolunteers = 0;
  for (const evSet of studentEventCounts.values()) {
    if (evSet.size >= 2) returningVolunteers += 1;
    else firstTimeVolunteers += 1;
  }

  let requiredVolunteers = 0;
  for (const ev of events) {
    requiredVolunteers += Number(ev.maxVolunteers || 0);
  }

  let attendedVerified = 0;
  let attendedMarkedOnly = 0;
  let noShows = 0;
  let verifiedHours = 0;

  const monthlyMap = new Map<
    string,
    {month: string; hours: number; attended: number; applications: number}
  >();
  const yearlyMap = new Map<
    string,
    {year: string; hours: number; attended: number; events: number}
  >();

  for (const ev of events) {
    const yk = yearKey(ev.startDate || ev.createdAt);
    const y = yearlyMap.get(yk) || {year: yk, hours: 0, attended: 0, events: 0};
    y.events += 1;
    yearlyMap.set(yk, y);
  }

  for (const r of registrations) {
    const mk = monthKey(r.registeredAt || r.createdAt);
    const m = monthlyMap.get(mk) || {month: mk, hours: 0, attended: 0, applications: 0};
    m.applications += 1;
    monthlyMap.set(mk, m);
  }

  for (const a of attendances) {
    const refDate = a.verifiedAt || a.markedAt || a.createdAt;
    const mk = monthKey(refDate);
    const yk = yearKey(refDate);
    if (a.status === 'present') {
      if (a.verificationStatus === 'verified') {
        attendedVerified += 1;
        const hrs = Math.max(0, Number(a.hoursServed || 0));
        verifiedHours += hrs;
        const m = monthlyMap.get(mk) || {month: mk, hours: 0, attended: 0, applications: 0};
        m.hours = round2(m.hours + hrs);
        m.attended += 1;
        monthlyMap.set(mk, m);

        const y = yearlyMap.get(yk) || {year: yk, hours: 0, attended: 0, events: 0};
        y.hours = round2(y.hours + hrs);
        y.attended += 1;
        yearlyMap.set(yk, y);
      } else {
        attendedMarkedOnly += 1;
      }
    } else if (a.status === 'absent') {
      noShows += 1;
    }
  }

  const totalAttended = attendedVerified + attendedMarkedOnly;
  const attDenom = totalAttended + noShows;
  const attendancePercentage = attDenom > 0 ? round2((totalAttended / attDenom) * 100) : 0;

  const declineReasonCounts: Record<string, number> = {};
  for (const resp of declineResponses) {
    if (resp.declineReason) {
      declineReasonCounts[resp.declineReason] =
        (declineReasonCounts[resp.declineReason] || 0) + 1;
    }
  }

  const ratingCount = feedbacks.length;
  const avg = (fn: (f: (typeof feedbacks)[number]) => number) =>
    ratingCount > 0 ? round2(feedbacks.reduce((s, f) => s + fn(f), 0) / ratingCount) : 0;

  const feedbackSummary = {
    totalReviews: ratingCount,
    averageOverall: avg((f) => Number(f.overallRating || 0)),
    averageOrganization: avg((f) => Number(f.organizationRating || 0)),
    averageManagement: avg((f) => Number(f.managementRating || 0)),
    averageCommunication: avg((f) => Number(f.communicationRating || 0)),
    averageSafety: avg((f) => Number(f.safetyRating || 0)),
  };

  const eventBreakdown = events.map((ev) => {
    const eid = String(ev._id);
    const evRegs = registrations.filter((r) => String(r.eventId) === eid);
    const evAtt = attendances.filter((a) => String(a.eventId) === eid);
    const evFb = feedbacks.filter((f) => String(f.eventId) === eid);
    const impact = impactReports.find((ir) => String(ir.eventId) === eid);
    const evAccepted = evRegs.filter(
      (r) => normalizeRegStatus(String(r.status)) === 'approved'
    ).length;
    const evAttended = evAtt.filter((a) => a.status === 'present').length;
    const evVerifiedHours = round2(
      evAtt
        .filter((a) => a.status === 'present' && a.verificationStatus === 'verified')
        .reduce((s, a) => s + Math.max(0, Number(a.hoursServed || 0)), 0)
    );
    return {
      eventId: eid,
      title: ev.title,
      category: ev.category,
      status: ev.status,
      startDate: ev.startDate,
      requiredVolunteers: ev.maxVolunteers,
      applications: evRegs.length,
      accepted: evAccepted,
      attended: evAttended,
      verifiedHours: evVerifiedHours,
      averageRating:
        evFb.length > 0
          ? round2(evFb.reduce((s, f) => s + Number(f.overallRating || 0), 0) / evFb.length)
          : null,
      reviewCount: evFb.length,
      impactStatus: impact ? impact.verificationStatus : 'none',
      beneficiariesReached: impact ? Number(impact.beneficiariesReached || 0) : 0,
    };
  });

  const reportedBeneficiaries = impactReports.reduce(
    (s, r) => s + Number(r.beneficiariesReached || 0),
    0
  );
  const verifiedBeneficiaries = impactReports
    .filter((r) => r.verificationStatus === 'verified')
    .reduce((s, r) => s + Number(r.beneficiariesReached || 0), 0);

  return {
    applications: appCounts,
    recruitment: {
      requiredVolunteers,
      recruitedVolunteers: appCounts.accepted,
      attendedVolunteers: totalAttended,
      fillRate:
        requiredVolunteers > 0 ? round2((appCounts.accepted / requiredVolunteers) * 100) : 0,
      returningVolunteers,
      firstTimeVolunteers,
    },
    attendance: {
      attended: totalAttended,
      attendedVerified,
      attendedMarkedOnly,
      noShows,
      attendancePercentage,
      verifiedHours: round2(verifiedHours),
    },
    feedback: feedbackSummary,
    declineReasonCounts,
    impactSummary: {
      totalReports: impactReports.length,
      verifiedReports: impactReports.filter((r) => r.verificationStatus === 'verified').length,
      reportedBeneficiaries,
      verifiedBeneficiaries,
    },
    eventBreakdown,
    monthlyTrends: Array.from(monthlyMap.values()).sort((a, b) =>
      a.month.localeCompare(b.month)
    ),
    yearlyTrends: Array.from(yearlyMap.values()).sort((a, b) =>
      a.year.localeCompare(b.year)
    ),
  };
}

export async function buildAdminPlatformAnalytics(
  filters: {
    from?: string;
    to?: string;
    category?: string;
    status?: string;
    eventId?: string;
  } = {}
) {
  const {fromDate, toDate} = parseDateRange(filters);
  const categoryFilter = (filters.category || '').trim().toLowerCase();
  const statusFilter = (filters.status || '').trim().toLowerCase();

  const [
    users,
    studentProfilesCount,
    ngoProfiles,
    allEvents,
    allRegistrations,
    allAttendances,
    certificates,
    credits,
    impactReports,
    feedbacks,
  ] = await Promise.all([
    User.find({}).select('role status createdAt').lean(),
    StudentProfile.countDocuments({}),
    NgoProfile.find({}).select('userId organizationName').lean(),
    Event.find({}).lean(),
    Registration.find({}).lean(),
    Attendance.find({}).lean(),
    Certificate.find({}).select('status issuedAt').lean(),
    CreditTransaction.find({}).select('credits createdAt').lean(),
    ImpactReport.find({}).lean(),
    EventFeedback.find({}).select('overallRating moderationStatus').lean(),
  ]);

  const userCounts = {
    totalUsers: users.length,
    totalStudents: users.filter((u) => u.role === 'student').length,
    totalNgos: users.filter((u) => u.role === 'ngo').length,
    totalAdmins: users.filter((u) => u.role === 'admin').length,
    activeUsers: users.filter((u) => u.status === 'approved').length,
    studentProfiles: studentProfilesCount,
    ngoProfiles: ngoProfiles.length,
    ngoApproved: users.filter((u) => u.role === 'ngo' && u.status === 'approved').length,
    ngoPending: users.filter(
      (u) =>
        u.role === 'ngo' &&
        (u.status === 'pending' || u.status === 'more_docs_needed')
    ).length,
    ngoRejected: users.filter((u) => u.role === 'ngo' && u.status === 'rejected').length,
  };

  const filteredEvents = allEvents.filter((e) => {
    if (
      filters.eventId &&
      mongoose.isValidObjectId(filters.eventId) &&
      String(e._id) !== filters.eventId
    ) {
      return false;
    }
    if (categoryFilter && String(e.category || '').toLowerCase() !== categoryFilter) {
      return false;
    }
    if (statusFilter && String(e.status || '').toLowerCase() !== statusFilter) {
      return false;
    }
    return inDateRange(e.startDate || e.createdAt, fromDate, toDate);
  });
  const evIdSet = new Set(filteredEvents.map((e) => String(e._id)));

  const eventsByStatus: Record<string, number> = {};
  const eventsByCategory: Record<string, number> = {};
  for (const ev of filteredEvents) {
    eventsByStatus[ev.status] = (eventsByStatus[ev.status] || 0) + 1;
    const cat = ev.category || 'General';
    eventsByCategory[cat] = (eventsByCategory[cat] || 0) + 1;
  }

  const filteredRegs = allRegistrations.filter((r) => evIdSet.has(String(r.eventId)));
  const applications = {
    total: filteredRegs.length,
    accepted: 0,
    rejected: 0,
    pending: 0,
    withdrawn: 0,
    waitlisted: 0,
  };
  for (const r of filteredRegs) {
    const s = normalizeRegStatus(String(r.status));
    if (s === 'approved') applications.accepted += 1;
    else if (s === 'rejected') applications.rejected += 1;
    else if (s === 'pending') applications.pending += 1;
    else if (s === 'cancelled') applications.withdrawn += 1;
    else if (s === 'waitlisted') applications.waitlisted += 1;
  }

  const filteredAtt = allAttendances.filter((a) => evIdSet.has(String(a.eventId)));
  let verifiedAttendance = 0;
  let noShows = 0;
  let verifiedHours = 0;
  for (const a of filteredAtt) {
    if (a.status === 'present' && a.verificationStatus === 'verified') {
      verifiedAttendance += 1;
      verifiedHours += Math.max(0, Number(a.hoursServed || 0));
    } else if (a.status === 'absent') {
      noShows += 1;
    }
  }

  const monthlyGrowthMap = new Map<
    string,
    {month: string; users: number; events: number; verifiedHours: number}
  >();
  const yearlyGrowthMap = new Map<
    string,
    {year: string; users: number; events: number; verifiedHours: number}
  >();

  for (const u of users) {
    if (!inDateRange(u.createdAt, fromDate, toDate)) continue;
    const mk = monthKey(u.createdAt);
    const yk = yearKey(u.createdAt);
    const m = monthlyGrowthMap.get(mk) || {
      month: mk,
      users: 0,
      events: 0,
      verifiedHours: 0,
    };
    m.users += 1;
    monthlyGrowthMap.set(mk, m);
    const y = yearlyGrowthMap.get(yk) || {year: yk, users: 0, events: 0, verifiedHours: 0};
    y.users += 1;
    yearlyGrowthMap.set(yk, y);
  }

  for (const ev of filteredEvents) {
    const mk = monthKey(ev.createdAt || ev.startDate);
    const yk = yearKey(ev.createdAt || ev.startDate);
    const m = monthlyGrowthMap.get(mk) || {
      month: mk,
      users: 0,
      events: 0,
      verifiedHours: 0,
    };
    m.events += 1;
    monthlyGrowthMap.set(mk, m);
    const y = yearlyGrowthMap.get(yk) || {year: yk, users: 0, events: 0, verifiedHours: 0};
    y.events += 1;
    yearlyGrowthMap.set(yk, y);
  }

  for (const a of filteredAtt) {
    if (a.status === 'present' && a.verificationStatus === 'verified') {
      const ref = a.verifiedAt || a.markedAt || a.createdAt;
      const hrs = Math.max(0, Number(a.hoursServed || 0));
      const mk = monthKey(ref);
      const yk = yearKey(ref);
      const m = monthlyGrowthMap.get(mk) || {
        month: mk,
        users: 0,
        events: 0,
        verifiedHours: 0,
      };
      m.verifiedHours = round2(m.verifiedHours + hrs);
      monthlyGrowthMap.set(mk, m);
      const y = yearlyGrowthMap.get(yk) || {
        year: yk,
        users: 0,
        events: 0,
        verifiedHours: 0,
      };
      y.verifiedHours = round2(y.verifiedHours + hrs);
      yearlyGrowthMap.set(yk, y);
    }
  }

  const netCredits = round2(credits.reduce((s, c) => s + Number(c.credits || 0), 0));
  const issuedCertificates = certificates.filter((c) => c.status === 'issued').length;
  const revokedCertificates = certificates.filter((c) => c.status === 'revoked').length;

  const filteredImpact = impactReports.filter((ir) => evIdSet.has(String(ir.eventId)));
  const reportedBeneficiaries = filteredImpact.reduce(
    (s, r) => s + Number(r.beneficiariesReached || 0),
    0
  );
  const verifiedBeneficiaries = filteredImpact
    .filter((r) => r.verificationStatus === 'verified')
    .reduce((s, r) => s + Number(r.beneficiariesReached || 0), 0);

  return {
    users: userCounts,
    events: {
      total: filteredEvents.length,
      byStatus: eventsByStatus,
      byCategory: eventsByCategory,
      options: allEvents
        .map((e) => ({id: String(e._id), title: e.title, category: e.category}))
        .slice(0, 100),
    },
    applications,
    attendance: {
      verifiedAttendance,
      noShows,
      verifiedHours: round2(verifiedHours),
      attendancePercentage:
        verifiedAttendance + noShows > 0
          ? round2((verifiedAttendance / (verifiedAttendance + noShows)) * 100)
          : 0,
    },
    impact: {
      issuedCertificates,
      revokedCertificates,
      netCredits: Math.max(0, netCredits),
      totalImpactReports: filteredImpact.length,
      pendingImpactReports: filteredImpact.filter((r) => r.verificationStatus === 'reported')
        .length,
      verifiedImpactReports: filteredImpact.filter((r) => r.verificationStatus === 'verified')
        .length,
      reportedBeneficiaries,
      verifiedBeneficiaries,
      publishedFeedbackCount: feedbacks.filter((f) => f.moderationStatus === 'published')
        .length,
      flaggedFeedbackCount: feedbacks.filter((f) => f.moderationStatus === 'flagged').length,
    },
    monthlyGrowth: Array.from(monthlyGrowthMap.values()).sort((a, b) =>
      a.month.localeCompare(b.month)
    ),
    yearlyGrowth: Array.from(yearlyGrowthMap.values()).sort((a, b) =>
      a.year.localeCompare(b.year)
    ),
  };
}
