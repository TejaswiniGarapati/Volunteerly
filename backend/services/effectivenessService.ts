import mongoose from 'mongoose';
import {Attendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Certificate} from '../models/Certificate.ts';
import {Event} from '../models/Event.ts';
import {EventFeedback} from '../models/EventFeedback.ts';
import {ImpactReport} from '../models/ImpactReport.ts';
import {Registration, type RegistrationStatus} from '../models/Registration.ts';
import {StudentPreference} from '../models/StudentPreference.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {Task} from '../models/Task.ts';
import {APPROVED_REGISTRATION_STATUSES} from '../utils/eventLifecycle.ts';

export interface EffectivenessWeightsConfig {
  reliability: {
    attendanceWeight: number;
    completionWeight: number;
    punctualityWeight: number;
  };
  performance: {
    taskCompletionWeight: number;
    feedbackWeight: number;
    verifiedHoursBonusMax: number;
  };
  experience: {
    eventsCap: number;
    hoursCap: number;
    certificatesCap: number;
  };
}

export const DEFAULT_EFFECTIVENESS_CONFIG: EffectivenessWeightsConfig = {
  reliability: {
    attendanceWeight: 0.55,
    completionWeight: 0.3,
    punctualityWeight: 0.15,
  },
  performance: {
    taskCompletionWeight: 0.55,
    feedbackWeight: 0.35,
    verifiedHoursBonusMax: 10,
  },
  experience: {
    eventsCap: 15,
    hoursCap: 120,
    certificatesCap: 10,
  },
};

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

export interface VolunteerEffectivenessProfile {
  studentUserId: string;
  scores: {
    reliability: {
      score: number;
      tier: 'building' | 'steady' | 'strong';
      explanation: string;
      breakdown: {
        verifiedPresentCount: number;
        verifiedAbsentCount: number;
        approvedRegistrations: number;
        cancelledAfterApproval: number;
      };
    };
    performance: {
      score: number;
      tier: 'building' | 'steady' | 'strong';
      explanation: string;
      breakdown: {
        completedTasks: number;
        totalAssignedTasks: number;
        verifiedHoursTotal: number;
        feedbackCount: number;
      };
    };
    experience: {
      score: number;
      tier: 'newcomer' | 'active' | 'seasoned';
      explanation: string;
      breakdown: {
        verifiedEventsCompleted: number;
        verifiedHoursTotal: number;
        issuedCertificates: number;
        distinctCategories: number;
      };
    };
  };
  dataProvenance: {
    verifiedRecordsCount: number;
    selfReportedSkillsCount: number;
    selfReportedQualificationsCount: number;
    sensitiveAttributesExcluded: string[];
    autoExclusionAllowed: false;
  };
  openDisputesCount: number;
}

/**
 * Computes 3 separate, transparent, explainable effectiveness scores strictly from
 * verified records. Never reads Aadhaar or sensitive attributes, and never excludes
 * students automatically based on a low score.
 */
export async function computeVolunteerEffectivenessProfile(
  studentUserId: mongoose.Types.ObjectId | string,
  config: EffectivenessWeightsConfig = DEFAULT_EFFECTIVENESS_CONFIG
): Promise<VolunteerEffectivenessProfile> {
  const sid = String(studentUserId);

  const [
    profile,
    pref,
    registrations,
    verifiedAttendances,
    tasks,
    certificatesCount,
    feedbackSubmittedCount,
    disputeCount,
  ] = await Promise.all([
    StudentProfile.findOne({userId: sid}).select('skills').lean(),
    StudentPreference.findOne({studentUserId: sid})
      .select('skills qualifications')
      .lean(),
    Registration.find({studentUserId: sid})
      .select('eventId status')
      .lean(),
    Attendance.find({studentUserId: sid, verificationStatus: 'verified'})
      .select('eventId status hoursServed')
      .lean(),
    Task.find({assignedToStudentId: sid})
      .select('status')
      .lean(),
    Certificate.countDocuments({studentUserId: sid, status: 'issued'}),
    EventFeedback.countDocuments({studentUserId: sid}),
    AuditLog.countDocuments({
      action: 'EFFECTIVENESS_DISPUTE_SUBMITTED',
      targetUserId: new mongoose.Types.ObjectId(sid),
    }),
  ]);

  const approvedSet = new Set<string>(APPROVED_REGISTRATION_STATUSES as readonly string[]);
  const approvedRegs = registrations.filter((r) => approvedSet.has(r.status)).length;
  const cancelledRegs = registrations.filter((r) => r.status === 'cancelled').length;

  const verifiedPresent = verifiedAttendances.filter((a) => a.status === 'present');
  const verifiedAbsent = verifiedAttendances.filter((a) => a.status === 'absent').length;
  const totalAttendanceEvents = verifiedPresent.length + verifiedAbsent;
  const verifiedHoursTotal = Math.round(
    verifiedPresent.reduce((sum, a) => sum + Math.max(0, Number(a.hoursServed || 0)), 0) * 10
  ) / 10;

  const attendedEventIds = Array.from(new Set(verifiedPresent.map((a) => String(a.eventId))));
  let distinctCategories = 0;
  if (attendedEventIds.length > 0) {
    const evs = await Event.find({_id: {$in: attendedEventIds}})
      .select('category')
      .lean();
    distinctCategories = new Set(evs.map((e) => String(e.category || '').toLowerCase()).filter(Boolean)).size;
  }

  // 1. Reliability score (verified attendance + follow-through)
  const attendanceRatio =
    totalAttendanceEvents > 0 ? verifiedPresent.length / totalAttendanceEvents : 0.7;
  const followThroughDenominator = approvedRegs + cancelledRegs;
  const followThroughRatio =
    followThroughDenominator > 0 ? approvedRegs / followThroughDenominator : 0.75;
  const reliabilityRaw =
    attendanceRatio * 100 * config.reliability.attendanceWeight +
    followThroughRatio * 100 * config.reliability.completionWeight +
    (verifiedPresent.length > 0 ? 90 : 65) * config.reliability.punctualityWeight;
  const reliabilityScore = clampScore(reliabilityRaw);

  // 2. Performance score (completed verified tasks + participation hours)
  const completedTasks = tasks.filter((t) => t.status === 'completed').length;
  const taskRatio = tasks.length > 0 ? completedTasks / tasks.length : 0.65;
  const engagementRatio = Math.min(1, feedbackSubmittedCount / Math.max(1, attendedEventIds.length));
  const hoursBonus = Math.min(
    config.performance.verifiedHoursBonusMax,
    verifiedHoursTotal / 4
  );
  const performanceRaw =
    taskRatio * 100 * config.performance.taskCompletionWeight +
    (engagementRatio * 100 * 0.4 + 60) * config.performance.feedbackWeight +
    hoursBonus;
  const performanceScore = clampScore(performanceRaw);

  // 3. Experience score (verified events + hours + certificates + breadth)
  const eventsPart = Math.min(1, attendedEventIds.length / config.experience.eventsCap) * 45;
  const hoursPart = Math.min(1, verifiedHoursTotal / config.experience.hoursCap) * 35;
  const certsPart = Math.min(1, certificatesCount / config.experience.certificatesCap) * 15;
  const breadthPart = Math.min(1, distinctCategories / 4) * 5;
  const experienceScore = clampScore(eventsPart + hoursPart + certsPart + breadthPart);

  const selfSkills = new Set(
    [
      ...(Array.isArray(profile?.skills) ? profile!.skills : []),
      ...(Array.isArray(pref?.skills) ? pref!.skills : []),
    ].map((s) => String(s).trim().toLowerCase()).filter(Boolean)
  );
  const selfQuals = Array.isArray(pref?.qualifications) ? pref!.qualifications.filter(Boolean) : [];

  return {
    studentUserId: sid,
    scores: {
      reliability: {
        score: reliabilityScore,
        tier: reliabilityScore >= 80 ? 'strong' : reliabilityScore >= 60 ? 'steady' : 'building',
        explanation:
          totalAttendanceEvents > 0
            ? `Based on ${verifiedPresent.length} verified present and ${verifiedAbsent} absent record(s), plus ${approvedRegs} approved vs ${cancelledRegs} cancelled registration(s).`
            : 'Baseline score shown because verified attendance history is still building.',
        breakdown: {
          verifiedPresentCount: verifiedPresent.length,
          verifiedAbsentCount: verifiedAbsent,
          approvedRegistrations: approvedRegs,
          cancelledAfterApproval: cancelledRegs,
        },
      },
      performance: {
        score: performanceScore,
        tier: performanceScore >= 80 ? 'strong' : performanceScore >= 60 ? 'steady' : 'building',
        explanation:
          tasks.length > 0
            ? `Based on ${completedTasks}/${tasks.length} completed task(s) and ${verifiedHoursTotal} verified hour(s).`
            : `Based on ${verifiedHoursTotal} verified hour(s); task history will strengthen this score.`,
        breakdown: {
          completedTasks,
          totalAssignedTasks: tasks.length,
          verifiedHoursTotal,
          feedbackCount: feedbackSubmittedCount,
        },
      },
      experience: {
        score: experienceScore,
        tier: experienceScore >= 70 ? 'seasoned' : experienceScore >= 30 ? 'active' : 'newcomer',
        explanation: `${attendedEventIds.length} verified event(s), ${verifiedHoursTotal} verified hour(s), ${certificatesCount} certificate(s) across ${distinctCategories} category(ies).`,
        breakdown: {
          verifiedEventsCompleted: attendedEventIds.length,
          verifiedHoursTotal,
          issuedCertificates: certificatesCount,
          distinctCategories,
        },
      },
    },
    dataProvenance: {
      verifiedRecordsCount: verifiedAttendances.length + completedTasks + certificatesCount,
      selfReportedSkillsCount: selfSkills.size,
      selfReportedQualificationsCount: selfQuals.length,
      sensitiveAttributesExcluded: ['aadhaar', 'religion', 'caste', 'income', 'medical', 'residential_address'],
      autoExclusionAllowed: false,
    },
    openDisputesCount: disputeCount,
  };
}

export async function submitEffectivenessDispute(params: {
  studentUserId: mongoose.Types.ObjectId | string;
  dimension: 'reliability' | 'performance' | 'experience';
  reason: string;
  evidenceNote?: string;
  ipAddress?: string;
}): Promise<{ok: true; auditLogId: string} | {ok: false; status: number; error: string}> {
  const allowed = new Set(['reliability', 'performance', 'experience']);
  if (!allowed.has(params.dimension)) {
    return {ok: false, status: 400, error: 'Dimension must be reliability, performance, or experience.'};
  }
  const reason = String(params.reason || '').trim().slice(0, 800);
  if (reason.length < 10) {
    return {ok: false, status: 400, error: 'Please explain the discrepancy in at least 10 characters.'};
  }

  const entry = await AuditLog.create({
    actorUserId: new mongoose.Types.ObjectId(String(params.studentUserId)),
    actorRole: 'student',
    action: 'EFFECTIVENESS_DISPUTE_SUBMITTED',
    targetUserId: new mongoose.Types.ObjectId(String(params.studentUserId)),
    details: {
      dimension: params.dimension,
      reason,
      evidenceNote: String(params.evidenceNote || '').trim().slice(0, 600),
      status: 'open_for_admin_review',
    },
    ipAddress: params.ipAddress || '',
  });

  return {ok: true, auditLogId: String(entry._id)};
}

export interface NgoReliabilityProfile {
  ngoUserId: string;
  verifiedMetrics: {
    completedEventsCount: number;
    cancelledEventsCount: number;
    totalPublishedEventsCount: number;
    cancellationRatePercent: number;
    averageVolunteerFeedback: number;
    feedbackCount: number;
    verifiedAttendanceRatePercent: number;
    outdoorSafetyCompliancePercent: number;
    timelyClosureRatePercent: number;
    certificatesIssuedCount: number;
    verifiedImpactReportsCount: number;
  };
  transparencyNotice: string;
  unresolvedComplaints: {
    count: number;
    publiclyPenalizedByUnverifiedComplaints: false;
    note: string;
  };
}

/**
 * ENGINE 4 — Trust & Impact Engine:
 * Computes a transparent NGO reliability profile strictly from verified records.
 * Unresolved/unverified complaints are kept explicitly separate and never publicly
 * penalize an NGO.
 */
export async function computeNgoReliabilityProfile(
  ngoUserId: mongoose.Types.ObjectId | string
): Promise<NgoReliabilityProfile> {
  const oid = new mongoose.Types.ObjectId(String(ngoUserId));

  const [events, certsCount, impactVerifiedCount, complaintLogsCount] = await Promise.all([
    Event.find({ngoUserId: oid})
      .select('status isOutdoor safetyDeclarationStatus closureCompletedAt completedAt endDate')
      .lean(),
    Certificate.countDocuments({ngoUserId: oid, status: 'issued'}),
    ImpactReport.countDocuments({ngoUserId: oid, verificationStatus: 'verified'}),
    AuditLog.countDocuments({
      targetUserId: oid,
      action: {$in: ['NGO_COMPLAINT_REPORTED', 'SAFETY_FLAG_RAISED']},
    }),
  ]);

  const nonDraftEvents = events.filter((e) => e.status !== 'draft');
  const completedEvents = nonDraftEvents.filter((e) => e.status === 'completed');
  const cancelledEvents = nonDraftEvents.filter((e) => e.status === 'cancelled');
  const outdoorEvents = nonDraftEvents.filter((e) => e.isOutdoor);
  const outdoorCompliant = outdoorEvents.filter(
    (e) => e.safetyDeclarationStatus === 'accepted' || e.safetyDeclarationStatus === 'approved'
  );
  const timelyClosed = completedEvents.filter((e) => Boolean(e.closureCompletedAt || e.completedAt));

  const eventIds = nonDraftEvents.map((e) => e._id);
  let averageFeedback = 0;
  let feedbackCount = 0;
  let verifiedAttendanceRatePercent = 0;

  if (eventIds.length > 0) {
    const [feedbacks, approvedCount, verifiedAttCount] = await Promise.all([
      EventFeedback.find({eventId: {$in: eventIds}, moderationStatus: {$ne: 'hidden'}})
        .select('overallRating')
        .lean(),
      Registration.countDocuments({
        eventId: {$in: eventIds},
        status: {$in: [...APPROVED_REGISTRATION_STATUSES] as unknown as RegistrationStatus[]},
      }),
      Attendance.countDocuments({
        eventId: {$in: eventIds},
        status: 'present',
        verificationStatus: 'verified',
      }),
    ]);

    feedbackCount = feedbacks.length;
    if (feedbackCount > 0) {
      averageFeedback = Math.round(
        (feedbacks.reduce((sum, f) => sum + Number(f.overallRating || 0), 0) / feedbackCount) * 100
      ) / 100;
    }
    verifiedAttendanceRatePercent =
      approvedCount > 0 ? Math.min(100, Math.round((verifiedAttCount / approvedCount) * 1000) / 10) : 0;
  }

  const cancellationRatePercent =
    nonDraftEvents.length > 0
      ? Math.round((cancelledEvents.length / nonDraftEvents.length) * 1000) / 10
      : 0;

  const outdoorSafetyCompliancePercent =
    outdoorEvents.length > 0
      ? Math.round((outdoorCompliant.length / outdoorEvents.length) * 1000) / 10
      : 100;

  const timelyClosureRatePercent =
    completedEvents.length > 0
      ? Math.round((timelyClosed.length / completedEvents.length) * 1000) / 10
      : 100;

  return {
    ngoUserId: String(ngoUserId),
    verifiedMetrics: {
      completedEventsCount: completedEvents.length,
      cancelledEventsCount: cancelledEvents.length,
      totalPublishedEventsCount: nonDraftEvents.length,
      cancellationRatePercent,
      averageVolunteerFeedback: averageFeedback,
      feedbackCount,
      verifiedAttendanceRatePercent,
      outdoorSafetyCompliancePercent,
      timelyClosureRatePercent,
      certificatesIssuedCount: certsCount,
      verifiedImpactReportsCount: impactVerifiedCount,
    },
    transparencyNotice:
      'All metrics above reflect verified platform records only. Unresolved complaints do not reduce verified ratings.',
    unresolvedComplaints: {
      count: complaintLogsCount,
      publiclyPenalizedByUnverifiedComplaints: false,
      note:
        complaintLogsCount > 0
          ? 'Unresolved items are tracked separately for admin review and are not displayed as public penalties.'
          : 'No unresolved complaints recorded.',
    },
  };
}
