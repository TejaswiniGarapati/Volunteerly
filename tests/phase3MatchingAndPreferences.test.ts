import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Event} from '../backend/models/Event.ts';
import {EventResponse} from '../backend/models/EventResponse.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {StudentRecommendation} from '../backend/models/StudentRecommendation.ts';
import {User} from '../backend/models/User.ts';
import studentRouter from '../backend/routes/studentRoutes.ts';
import {
  computeCategoryHistoryAdjustment,
  evaluateEventMatchForStudent,
} from '../backend/services/matchingService.ts';
import {env} from '../backend/config/env.ts';

type AnyDoc = Record<string, unknown> & {_id: mongoose.Types.ObjectId};

function matches(doc: AnyDoc, filter: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(filter)) {
    if (k === '$expr') continue;
    const actual = doc[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof mongoose.Types.ObjectId)) {
      const op = v as Record<string, unknown>;
      if ('$in' in op && Array.isArray(op.$in)) {
        if (!op.$in.some((item) => String(item) === String(actual))) return false;
        continue;
      }
      if ('$nin' in op && Array.isArray(op.$nin)) {
        if (op.$nin.some((item) => String(item) === String(actual))) return false;
        continue;
      }
      if ('$gte' in op) {
        const a = actual instanceof Date ? actual.getTime() : Number(actual);
        const b = op.$gte instanceof Date ? op.$gte.getTime() : Number(op.$gte);
        if (!(a >= b)) return false;
        continue;
      }
      if ('$gt' in op) {
        const a = actual instanceof Date ? actual.getTime() : Number(actual);
        const b = op.$gt instanceof Date ? op.$gt.getTime() : Number(op.$gt);
        if (!(a > b)) return false;
        continue;
      }
    }
    if (v instanceof RegExp) {
      if (!v.test(String(actual ?? ''))) return false;
      continue;
    }
    if (String(actual ?? '') !== String(v ?? '')) return false;
  }
  return true;
}

function makeQueryChain(rows: AnyDoc[]) {
  let result = [...rows];
  const chain = {
    select(_f: string) {
      return chain;
    },
    sort(spec: Record<string, number>) {
      const entries = Object.entries(spec);
      result.sort((a, b) => {
        for (const [k, dir] of entries) {
          const av = a[k] instanceof Date ? (a[k] as Date).getTime() : Number(a[k] ?? 0);
          const bv = b[k] instanceof Date ? (b[k] as Date).getTime() : Number(b[k] ?? 0);
          if (av !== bv) return dir < 0 ? bv - av : av - bv;
        }
        return 0;
      });
      return chain;
    },
    skip(n: number) {
      result = result.slice(n);
      return chain;
    },
    limit(n: number) {
      result = result.slice(0, n);
      return chain;
    },
    lean() {
      return Promise.resolve(result.map((r) => ({...r})));
    },
    then<TResult1 = AnyDoc[], TResult2 = never>(
      onfulfilled?: ((value: AnyDoc[]) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(result).then(onfulfilled, onrejected);
    },
  };
  return chain;
}

function makeSingleChain(doc: AnyDoc | null) {
  const chain = {
    select(_f: string) {
      return chain;
    },
    lean() {
      return Promise.resolve(doc ? {...doc} : null);
    },
    then<TResult1 = AnyDoc | null, TResult2 = never>(
      onfulfilled?: ((value: AnyDoc | null) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(doc).then(onfulfilled, onrejected);
    },
  };
  return chain;
}

test('matchingService differentiates interests/skills, location/availability mismatches, online/offline modes, and produces explainable reasons', () => {
  const now = new Date('2027-01-01T00:00:00Z');
  const saturdayMorningEvent = {
    category: 'Education',
    location: 'Hyderabad',
    isRemote: false,
    startDate: new Date('2027-01-09T09:00:00Z'), // Saturday morning UTC
    endDate: new Date('2027-01-09T13:00:00Z'),
    registrationDeadline: new Date('2027-01-08T23:59:00Z'),
    maxVolunteers: 20,
    registeredCount: 4,
    requiredSkills: ['Teaching', 'Mentoring'],
    requiredQualifications: [],
    timingSlot: 'morning' as const,
    eligibilityCriteria: {departments: [], yearsOfStudy: [], institutions: []},
    status: 'published' as const,
  };

  const strongMatch = evaluateEventMatchForStudent({
    event: saturdayMorningEvent,
    studentProfile: {
      department: 'CSE',
      yearOfStudy: '3rd Year',
      institution: 'VIT',
      skills: ['Teaching', 'Mentoring'],
    },
    preference: {
      preferredCategories: ['Education'],
      preferredLocations: ['Hyderabad'],
      preferredDays: ['saturday'],
      preferredTimings: ['morning'],
      volunteeringMode: 'offline',
    },
    now,
  });

  assert.equal(strongMatch.available, true);
  assert.equal(strongMatch.eligibilityPassed, true);
  assert.ok(strongMatch.score >= 90, `Expected high score, got ${strongMatch.score}`);
  assert.ok(strongMatch.matchReasons.some((r) => /Education/.test(r)));
  assert.ok(strongMatch.matchReasons.some((r) => /Teaching/.test(r)));
  assert.ok(strongMatch.matchReasons.some((r) => /Saturday/.test(r)));
  assert.ok(strongMatch.matchReasons.some((r) => /morning/i.test(r)));

  const weakMismatch = evaluateEventMatchForStudent({
    event: saturdayMorningEvent,
    studentProfile: {
      department: 'Civil',
      yearOfStudy: '1st Year',
      institution: 'Other College',
      skills: ['Photography'],
    },
    preference: {
      preferredCategories: ['Animal welfare'],
      preferredLocations: ['Chennai'],
      preferredDays: ['sunday'],
      preferredTimings: ['evening'],
      volunteeringMode: 'online',
    },
    now,
  });

  assert.equal(weakMismatch.eligibilityPassed, true);
  assert.equal(weakMismatch.score, 0);
  assert.equal(weakMismatch.meetsThreshold, false);

  // Remote event with online preference scores high on mode + location
  const remoteEvent = {
    ...saturdayMorningEvent,
    isRemote: true,
    category: 'Digital literacy',
  };
  const onlineStudent = evaluateEventMatchForStudent({
    event: remoteEvent,
    studentProfile: {
      department: 'CSE',
      yearOfStudy: '2nd Year',
      institution: 'NIT',
      skills: ['Teaching'],
    },
    preference: {
      preferredCategories: ['Digital literacy'],
      preferredLocations: ['Remote Only'],
      volunteeringMode: 'online',
    },
    now,
  });
  assert.equal(onlineStudent.breakdown.modeScore, 10);
  assert.equal(onlineStudent.breakdown.locationScore, 15);
  assert.ok(onlineStudent.matchReasons.some((r) => /Remote/i.test(r)));
});

test('matchingService enforces mandatory eligibility and excludes cancelled/expired/full/already-registered events', () => {
  const now = new Date('2027-01-01T00:00:00Z');
  const baseEvent = {
    category: 'Healthcare awareness',
    location: 'Pune',
    isRemote: false,
    startDate: new Date('2027-01-12T10:00:00Z'),
    endDate: new Date('2027-01-12T16:00:00Z'),
    registrationDeadline: new Date('2027-01-10T23:59:00Z'),
    maxVolunteers: 10,
    registeredCount: 2,
    requiredSkills: [],
    requiredQualifications: ['First Aid Certified'],
    timingSlot: 'morning' as const,
    eligibilityCriteria: {
      departments: ['Nursing', 'Biotech'],
      yearsOfStudy: ['3rd Year', '4th Year'],
      institutions: ['AIIMS Pune'],
    },
    status: 'published' as const,
  };

  const ineligible = evaluateEventMatchForStudent({
    event: baseEvent,
    studentProfile: {
      department: 'History',
      yearOfStudy: '1st Year',
      institution: 'Different University',
      skills: [],
    },
    preference: {
      preferredCategories: ['Healthcare awareness'],
      qualifications: [],
    },
    now,
  });

  assert.equal(ineligible.available, true);
  assert.equal(ineligible.eligibilityPassed, false);
  assert.equal(ineligible.score, 0);
  assert.equal(ineligible.ineligibilityReasons.length, 4);

  const eligible = evaluateEventMatchForStudent({
    event: baseEvent,
    studentProfile: {
      department: 'Nursing',
      yearOfStudy: '3rd Year',
      institution: 'AIIMS Pune',
      skills: [],
    },
    preference: {
      preferredCategories: ['Healthcare awareness'],
      qualifications: ['First Aid Certified'],
    },
    now,
  });
  assert.equal(eligible.eligibilityPassed, true);
  assert.ok(eligible.score > 0);

  // Unavailable states
  for (const unavailablePatch of [
    {status: 'cancelled' as const},
    {status: 'completed' as const},
    {status: 'draft' as const},
    {registeredCount: 10},
    {registrationDeadline: new Date('2026-12-20T00:00:00Z')},
    {endDate: new Date('2026-12-25T00:00:00Z')},
  ]) {
    const res = evaluateEventMatchForStudent({
      event: {...baseEvent, ...unavailablePatch},
      studentProfile: {
        department: 'Nursing',
        yearOfStudy: '3rd Year',
        institution: 'AIIMS Pune',
        skills: [],
      },
      now,
    });
    assert.equal(res.available, false);
    assert.equal(res.eligibilityPassed, false);
  }

  // Already registered excluded
  const alreadyReg = evaluateEventMatchForStudent({
    event: baseEvent,
    studentProfile: {
      department: 'Nursing',
      yearOfStudy: '3rd Year',
      institution: 'AIIMS Pune',
      skills: [],
    },
    existingRegistrationStatus: 'approved',
    now,
  });
  assert.equal(alreadyReg.available, false);
});

test('single NO response never reduces category interest; repeated explicit declines nudge softly without overwriting explicit preferences', () => {
  const singleNo = computeCategoryHistoryAdjustment({
    category: 'Environment',
    historySignals: {categoryCounts: {noNotInterested: {environment: 1}}},
    maxBonus: 5,
  });
  assert.equal(singleNo.adjustment, 0);

  const twoNos = computeCategoryHistoryAdjustment({
    category: 'Environment',
    historySignals: {categoryCounts: {noNotInterested: {environment: 2}}},
    maxBonus: 5,
  });
  assert.equal(twoNos.adjustment, 0);

  const repeatedNos = computeCategoryHistoryAdjustment({
    category: 'Environment',
    historySignals: {categoryCounts: {noNotInterested: {environment: 4}}},
    maxBonus: 5,
  });
  assert.equal(repeatedNos.adjustment, -2);

  const completedOffsets = computeCategoryHistoryAdjustment({
    category: 'Environment',
    historySignals: {
      categoryCounts: {noNotInterested: {environment: 4}, completed: {environment: 1}},
    },
    maxBonus: 5,
  });
  assert.ok(completedOffsets.adjustment > 0);
});

test('Student preference GET/PUT/RESET and GET recommendations enforce RBAC, isolation, explainability, and audit logging', async () => {
  const prevSecret = env.jwtSecret;
  const prevReadyState = mongoose.connection.readyState;
  env.jwtSecret = 'test-phase3-jwt-secret-key-123456';
  Object.defineProperty(mongoose.connection, 'readyState', {
    value: 1,
    configurable: true,
  });

  const studentAId = new mongoose.Types.ObjectId();
  const studentBId = new mongoose.Types.ObjectId();
  const ngoId = new mongoose.Types.ObjectId();
  const eventEduId = new mongoose.Types.ObjectId();
  const eventEnvId = new mongoose.Types.ObjectId();
  const eventFullId = new mongoose.Types.ObjectId();

  const users: AnyDoc[] = [
    {_id: studentAId, email: 'a@college.edu', role: 'student', status: 'approved', tokenVersion: 0, mustChangePassword: false},
    {_id: studentBId, email: 'b@college.edu', role: 'student', status: 'approved', tokenVersion: 0, mustChangePassword: false},
    {_id: ngoId, email: 'ngo@org.org', role: 'ngo', status: 'approved', tokenVersion: 0, mustChangePassword: false},
  ];
  const profiles: AnyDoc[] = [
    {_id: new mongoose.Types.ObjectId(), userId: studentAId, department: 'CSE', yearOfStudy: '3rd Year', institution: 'VIT', skills: ['Python']},
    {_id: new mongoose.Types.ObjectId(), userId: studentBId, department: 'Mechanical', yearOfStudy: '2nd Year', institution: 'NIT', skills: ['First Aid']},
  ];
  const ngoProfiles: AnyDoc[] = [
    {_id: new mongoose.Types.ObjectId(), userId: ngoId, organizationName: 'Hope Trust', organizationType: 'Registered Trust', city: 'Hyderabad', state: 'Telangana', website: ''},
  ];
  const prefs: AnyDoc[] = [];
  const recs: AnyDoc[] = [];
  const audits: AnyDoc[] = [];
  const events: AnyDoc[] = [
    {
      _id: eventEduId,
      ngoUserId: ngoId,
      title: 'Weekend Digital Literacy Workshop',
      description: 'Teach basics of computers and internet safety.',
      category: 'Digital literacy',
      location: 'Hyderabad',
      isRemote: false,
      startDate: new Date('2027-02-06T09:00:00Z'),
      endDate: new Date('2027-02-06T13:00:00Z'),
      registrationDeadline: new Date('2027-02-05T23:59:00Z'),
      maxVolunteers: 20,
      registeredCount: 2,
      creditAwardMode: 'per_event',
      creditsOffered: 10,
      maxCreditsPerEvent: 10,
      requiredSkills: ['Python'],
      requiredQualifications: [],
      timingSlot: 'morning',
      eligibilityCriteria: {departments: [], yearsOfStudy: [], institutions: []},
      status: 'published',
    },
    {
      _id: eventEnvId,
      ngoUserId: ngoId,
      title: 'Lake Clean-Up Drive',
      description: 'Community clean-up around municipal lake.',
      category: 'Environment',
      location: 'Chennai',
      isRemote: false,
      startDate: new Date('2027-02-07T09:00:00Z'),
      endDate: new Date('2027-02-07T13:00:00Z'),
      registrationDeadline: new Date('2027-02-06T23:59:00Z'),
      maxVolunteers: 20,
      registeredCount: 1,
      creditAwardMode: 'per_event',
      creditsOffered: 8,
      maxCreditsPerEvent: 8,
      requiredSkills: [],
      requiredQualifications: [],
      timingSlot: 'morning',
      eligibilityCriteria: {departments: [], yearsOfStudy: [], institutions: []},
      status: 'published',
    },
    {
      _id: eventFullId,
      ngoUserId: ngoId,
      title: 'Full Capacity Camp',
      description: 'Already completely filled volunteer camp.',
      category: 'Education',
      location: 'Hyderabad',
      isRemote: false,
      startDate: new Date('2027-02-10T09:00:00Z'),
      endDate: new Date('2027-02-10T13:00:00Z'),
      registrationDeadline: new Date('2027-02-09T23:59:00Z'),
      maxVolunteers: 5,
      registeredCount: 5,
      creditAwardMode: 'per_event',
      creditsOffered: 10,
      maxCreditsPerEvent: 10,
      requiredSkills: [],
      requiredQualifications: [],
      timingSlot: 'morning',
      eligibilityCriteria: {departments: [], yearsOfStudy: [], institutions: []},
      status: 'published',
    },
  ];

  // Save originals to restore cleanly
  const originals = {
    userFindById: User.findById,
    studentProfileFindOne: StudentProfile.findOne,
    ngoProfileFind: NgoProfile.find,
    prefFindOne: StudentPreference.findOne,
    prefPrototypeSave: StudentPreference.prototype.save,
    recCount: StudentRecommendation.countDocuments,
    recFind: StudentRecommendation.find,
    recFindOneAndUpdate: StudentRecommendation.findOneAndUpdate,
    recDeleteMany: StudentRecommendation.deleteMany,
    eventFind: Event.find,
    regFind: Registration.find,
    respFind: EventResponse.find,
    auditCreate: AuditLog.create,
  };

  User.findById = ((id: unknown) =>
    Promise.resolve(users.find((u) => String(u._id) === String(id)) || null)) as typeof User.findById;
  StudentProfile.findOne = ((q: Record<string, unknown>) =>
    makeSingleChain(profiles.find((p) => matches(p, q)) || null)) as typeof StudentProfile.findOne;
  NgoProfile.find = ((q: Record<string, unknown>) =>
    makeQueryChain(ngoProfiles.filter((n) => matches(n, q)))) as typeof NgoProfile.find;
  StudentPreference.findOne = ((q: Record<string, unknown>) => {
    const found = prefs.find((p) => matches(p, q)) || null;
    if (!found) return makeSingleChain(null);
    const doc = new StudentPreference(found);
    doc._id = found._id;
    return makeSingleChain(doc as unknown as AnyDoc);
  }) as typeof StudentPreference.findOne;
  StudentPreference.prototype.save = async function () {
    const obj = this.toObject() as AnyDoc;
    const idx = prefs.findIndex((p) => String(p.studentUserId) === String(obj.studentUserId));
    if (idx >= 0) prefs[idx] = {...prefs[idx], ...obj, updatedAt: new Date()};
    else prefs.push({...obj, updatedAt: new Date()});
    return this;
  };
  Event.find = ((q: Record<string, unknown>) => {
    const filtered = events.filter((ev) => {
      if (!matches(ev, q)) return false;
      if (q.$expr) {
        return Number(ev.registeredCount) < Number(ev.maxVolunteers);
      }
      return true;
    });
    return makeQueryChain(filtered);
  }) as typeof Event.find;
  Registration.find = (() => makeQueryChain([])) as typeof Registration.find;
  EventResponse.find = (() => makeQueryChain([])) as typeof EventResponse.find;
  StudentRecommendation.countDocuments = ((q: Record<string, unknown>) =>
    Promise.resolve(recs.filter((r) => matches(r, q)).length)) as typeof StudentRecommendation.countDocuments;
  StudentRecommendation.find = ((q: Record<string, unknown>) =>
    makeQueryChain(recs.filter((r) => matches(r, q)))) as typeof StudentRecommendation.find;
  StudentRecommendation.findOneAndUpdate = ((
    filter: Record<string, unknown>,
    update: {$set?: Record<string, unknown>; $setOnInsert?: Record<string, unknown>}
  ) => {
    const idx = recs.findIndex((r) => matches(r, filter));
    if (idx >= 0) {
      recs[idx] = {...recs[idx], ...(update.$set || {})};
      return Promise.resolve(recs[idx]);
    }
    const created: AnyDoc = {
      _id: new mongoose.Types.ObjectId(),
      studentUserId: filter.studentUserId,
      eventId: filter.eventId,
      ...(update.$setOnInsert || {}),
      ...(update.$set || {}),
    };
    recs.push(created);
    return Promise.resolve(created);
  }) as typeof StudentRecommendation.findOneAndUpdate;
  StudentRecommendation.deleteMany = ((q: Record<string, unknown>) => {
    for (let i = recs.length - 1; i >= 0; i--) {
      if (matches(recs[i], q)) recs.splice(i, 1);
    }
    return Promise.resolve({deletedCount: 0});
  }) as typeof StudentRecommendation.deleteMany;
  AuditLog.create = (async (entry: AnyDoc) => {
    audits.push(entry);
    return entry;
  }) as typeof AuditLog.create;

  const app = express();
  app.use(express.json());
  app.use('/api/student', studentRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address() as {port: number};
  const baseUrl = `http://127.0.0.1:${addr.port}/api/student`;

  const tokenA = jwt.sign({userId: String(studentAId), role: 'student', scope: 'full', tokenVersion: 0}, env.jwtSecret);
  const tokenB = jwt.sign({userId: String(studentBId), role: 'student', scope: 'full', tokenVersion: 0}, env.jwtSecret);
  const tokenNgo = jwt.sign({userId: String(ngoId), role: 'ngo', scope: 'full', tokenVersion: 0}, env.jwtSecret);

  try {
    // NGO blocked by RBAC
    const ngoAttempt = await fetch(`${baseUrl}/preferences`, {
      headers: {Authorization: `Bearer ${tokenNgo}`},
    });
    assert.equal(ngoAttempt.status, 403);

    // Student A updates preferences
    const putRes = await fetch(`${baseUrl}/preferences`, {
      method: 'PUT',
      headers: {Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({
        preferredCategories: ['Digital literacy'],
        preferredLocations: ['Hyderabad'],
        preferredDays: ['saturday'],
        preferredTimings: ['morning'],
        volunteeringMode: 'offline',
      }),
    });
    assert.equal(putRes.status, 200);
    const putData = await putRes.json();
    assert.deepEqual(putData.preferences.preferredCategories, ['Digital literacy']);
    assert.ok(audits.some((a) => a.action === 'STUDENT_PREFERENCES_UPDATED'));

    // Student A cannot tamper with system-managed categoryAffinities or studentUserId
    const tamperRes = await fetch(`${baseUrl}/preferences`, {
      method: 'PUT',
      headers: {Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({studentUserId: String(studentBId), preferredCategories: ['Education']}),
    });
    assert.equal(tamperRes.status, 400);

    // Student A gets ranked, explainable recommendations (full capacity excluded)
    const recResA = await fetch(`${baseUrl}/recommendations?page=1&limit=10`, {
      headers: {Authorization: `Bearer ${tokenA}`},
    });
    assert.equal(recResA.status, 200);
    const recDataA = await recResA.json();
    assert.equal(recDataA.recommendations.length, 2);
    assert.equal(recDataA.recommendations[0].eventId, String(eventEduId));
    assert.ok(recDataA.recommendations[0].score > recDataA.recommendations[1].score);
    assert.ok(recDataA.recommendations[0].matchReasons.some((r: string) => /Digital literacy/.test(r)));

    // Student B cannot see Student A's preferences
    const getResB = await fetch(`${baseUrl}/preferences`, {
      headers: {Authorization: `Bearer ${tokenB}`},
    });
    assert.equal(getResB.status, 200);
    const getDataB = await getResB.json();
    assert.deepEqual(getDataB.preferences.preferredCategories, []);

    // Student A resets preferences
    const resetRes = await fetch(`${baseUrl}/preferences/reset`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({clearLearnedAffinities: true}),
    });
    assert.equal(resetRes.status, 200);
    const resetData = await resetRes.json();
    assert.deepEqual(resetData.preferences.preferredCategories, []);
    assert.equal(resetData.preferences.volunteeringMode, 'both');
    assert.ok(resetData.preferences.resetAt);
    assert.ok(audits.some((a) => a.action === 'STUDENT_PREFERENCES_RESET'));
  } finally {
    server.close();
    User.findById = originals.userFindById;
    StudentProfile.findOne = originals.studentProfileFindOne;
    NgoProfile.find = originals.ngoProfileFind;
    StudentPreference.findOne = originals.prefFindOne;
    StudentPreference.prototype.save = originals.prefPrototypeSave;
    StudentRecommendation.countDocuments = originals.recCount;
    StudentRecommendation.find = originals.recFind;
    StudentRecommendation.findOneAndUpdate = originals.recFindOneAndUpdate;
    StudentRecommendation.deleteMany = originals.recDeleteMany;
    Event.find = originals.eventFind;
    Registration.find = originals.regFind;
    EventResponse.find = originals.respFind;
    AuditLog.create = originals.auditCreate;
    env.jwtSecret = prevSecret;
    Object.defineProperty(mongoose.connection, 'readyState', {
      value: prevReadyState,
      configurable: true,
    });
  }
});
