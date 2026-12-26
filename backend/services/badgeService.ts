import mongoose from 'mongoose';
import {Attendance} from '../models/Attendance.ts';
import {Certificate} from '../models/Certificate.ts';
import {CreditTransaction} from '../models/CreditTransaction.ts';
import {Event} from '../models/Event.ts';
import {StudentBadge, type BadgeTier} from '../models/StudentBadge.ts';

interface BadgeDefinition {
  code: string;
  label: string;
  description: string;
  tier: BadgeTier;
  metric: 'verifiedEvents' | 'verifiedHours' | 'distinctCategories' | 'issuedCertificates' | 'netCredits';
  target: number;
}

export const BADGE_DEFINITIONS: BadgeDefinition[] = [
  {code: 'FIRST_STEP', label: 'First Step', description: 'Complete 1 verified volunteering event.', tier: 'bronze', metric: 'verifiedEvents', target: 1},
  {code: 'THREE_EVENTS', label: 'Active Helper', description: 'Complete 3 verified volunteering events.', tier: 'silver', metric: 'verifiedEvents', target: 3},
  {code: 'TEN_EVENTS', label: 'Community Pillar', description: 'Complete 10 verified volunteering events.', tier: 'platinum', metric: 'verifiedEvents', target: 10},
  {code: 'FIVE_HOURS', label: '5 Verified Hours', description: 'Contribute 5 verified volunteering hours.', tier: 'bronze', metric: 'verifiedHours', target: 5},
  {code: 'TWENTY_HOURS', label: '20 Verified Hours', description: 'Contribute 20 verified volunteering hours.', tier: 'silver', metric: 'verifiedHours', target: 20},
  {code: 'FIFTY_HOURS', label: '50 Verified Hours', description: 'Contribute 50 verified volunteering hours.', tier: 'gold', metric: 'verifiedHours', target: 50},
  {code: 'HUNDRED_HOURS', label: 'Century Volunteer', description: 'Contribute 100 verified volunteering hours.', tier: 'platinum', metric: 'verifiedHours', target: 100},
  {code: 'MULTI_CATEGORY', label: 'Versatile Impact', description: 'Serve across 3 distinct volunteering categories.', tier: 'silver', metric: 'distinctCategories', target: 3},
  {code: 'CERTIFIED_VOLUNTEER', label: 'Certified Volunteer', description: 'Earn at least 1 official issued certificate.', tier: 'gold', metric: 'issuedCertificates', target: 1},
  {code: 'CREDIT_BUILDER_50', label: 'Credit Builder', description: 'Accumulate 50 net verified volunteering credits.', tier: 'gold', metric: 'netCredits', target: 50},
];

export interface VerifiedStudentMetrics {
  verifiedEvents: number;
  verifiedHours: number;
  distinctCategories: number;
  issuedCertificates: number;
  netCredits: number;
}

export async function computeVerifiedStudentMetrics(
  studentUserId: mongoose.Types.ObjectId | string
): Promise<VerifiedStudentMetrics> {
  const [verifiedAttendances, credits, issuedCertificates] = await Promise.all([
    Attendance.find({
      studentUserId,
      status: 'present',
      verificationStatus: 'verified',
    })
      .select('eventId hoursServed')
      .lean(),
    CreditTransaction.find({studentUserId}).select('credits').lean(),
    Certificate.countDocuments({studentUserId, status: 'issued'}),
  ]);

  const eventIds = Array.from(new Set(verifiedAttendances.map((a) => String(a.eventId))));
  const events =
    eventIds.length > 0
      ? await Event.find({_id: {$in: eventIds}}).select('category').lean()
      : [];
  const distinctCategories = new Set(
    events.map((e) => String(e.category || '').trim().toLowerCase()).filter(Boolean)
  ).size;

  const verifiedHours =
    Math.round(
      verifiedAttendances.reduce((sum, a) => sum + Math.max(0, Number(a.hoursServed || 0)), 0) * 100
    ) / 100;
  const netCredits =
    Math.round(
      Math.max(0, credits.reduce((sum, c) => sum + Number(c.credits || 0), 0)) * 100
    ) / 100;

  return {
    verifiedEvents: eventIds.length,
    verifiedHours,
    distinctCategories,
    issuedCertificates,
    netCredits,
  };
}

export async function syncStudentBadges(
  studentUserId: mongoose.Types.ObjectId | string
) {
  const metrics = await computeVerifiedStudentMetrics(studentUserId);

  for (const def of BADGE_DEFINITIONS) {
    if (metrics[def.metric] >= def.target) {
      await StudentBadge.updateOne(
        {studentUserId, badgeCode: def.code},
        {
          $setOnInsert: {
            studentUserId,
            badgeCode: def.code,
            label: def.label,
            description: def.description,
            tier: def.tier,
            earnedAt: new Date(),
          },
        },
        {upsert: true}
      );
    }
  }

  const persisted = await StudentBadge.find({studentUserId})
    .sort({earnedAt: -1})
    .lean();
  const awardedMap = new Map(persisted.map((b) => [b.badgeCode, b]));

  const awarded = persisted.map((b) => ({
    code: b.badgeCode,
    label: b.label,
    description: b.description,
    tier: b.tier,
    earnedAt: b.earnedAt,
  }));

  const progress = BADGE_DEFINITIONS.map((def) => {
    const existing = awardedMap.get(def.code);
    const current = metrics[def.metric];
    return {
      code: def.code,
      label: def.label,
      description: def.description,
      tier: def.tier,
      earned: Boolean(existing),
      earnedAt: existing ? existing.earnedAt : null,
      current,
      target: def.target,
      percent: Math.min(100, Math.round((current / def.target) * 100)),
    };
  });

  return {metrics, awarded, progress};
}
