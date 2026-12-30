import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {Event} from '../backend/models/Event.ts';
import {EventInvitation} from '../backend/models/EventInvitation.ts';
import {EventResponse} from '../backend/models/EventResponse.ts';
import {EventUpdate} from '../backend/models/EventUpdate.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {Notification} from '../backend/models/Notification.ts';
import {Registration} from '../backend/models/Registration.ts';
import {StudentPreference} from '../backend/models/StudentPreference.ts';
import {StudentProfile} from '../backend/models/StudentProfile.ts';
import {User} from '../backend/models/User.ts';
import {Attendance} from '../backend/models/Attendance.ts';
import {CreditTransaction} from '../backend/models/CreditTransaction.ts';
import eventRouter from '../backend/routes/eventRoutes.ts';
import ngoRouter from '../backend/routes/ngoRoutes.ts';
import studentRouter from '../backend/routes/studentRoutes.ts';
import {
  acceptWaitlistSeatOffer,
  generateInvitationsForEvent,
  offerNextWaitlistedSeat,
} from '../backend/services/invitationService.ts';

type AnyDoc = Record<string, unknown> & {_id: mongoose.Types.ObjectId};

function matches(doc: AnyDoc, filter: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(filter)) {
    if (k === '$expr') {
      const expr = v as {$lt?: [string, string]};
      if (expr.$lt && expr.$lt[0] === '$registeredCount' && expr.$lt[1] === '$maxVolunteers') {
        if (!(Number(doc.registeredCount ?? 0) < Number(doc.maxVolunteers ?? 0))) {
          return false;
        }
      }
      continue;
    }
    if (k === '$or' && Array.isArray(v)) {
      if (!v.some((sub) => matches(doc, sub as Record<string, unknown>))) return false;
      continue;
    }
    const actual = doc[k];
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      !(v instanceof Date) &&
      !(v instanceof mongoose.Types.ObjectId) &&
      !(v instanceof RegExp)
    ) {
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
        if (actual === null || actual === undefined) return false;
        const a = actual instanceof Date ? actual.getTime() : Number(actual);
        const b = op.$gte instanceof Date ? op.$gte.getTime() : Number(op.$gte);
        if (!(a >= b)) return false;
        continue;
      }
      if ('$gt' in op) {
        if (actual === null || actual === undefined) return false;
        const a = actual instanceof Date ? actual.getTime() : Number(actual);
        const b = op.$gt instanceof Date ? op.$gt.getTime() : Number(op.$gt);
        if (!(a > b)) return false;
        continue;
      }
      if ('$lt' in op) {
        if (actual === null || actual === undefined) return false;
        const a = actual instanceof Date ? actual.getTime() : Number(actual);
        const b = op.$lt instanceof Date ? op.$lt.getTime() : Number(op.$lt);
        if (!(a < b)) return false;
        continue;
      }
      if ('$lte' in op) {
        if (actual === null || actual === undefined) return false;
        const a = actual instanceof Date ? actual.getTime() : Number(actual);
        const b = op.$lte instanceof Date ? op.$lte.getTime() : Number(op.$lte);
        if (!(a <= b)) return false;
        continue;
      }
    }
    if (v === null) {
      if (actual !== null && actual !== undefined) return false;
      continue;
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
          const rawA = a[k];
          const rawB = b[k];
          const av = rawA instanceof Date ? rawA.getTime() : Number(rawA ?? 0);
          const bv = rawB instanceof Date ? rawB.getTime() : Number(rawB ?? 0);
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

function applyUpdate(doc: AnyDoc, update: Record<string, unknown>) {
  if (update.$set && typeof update.$set === 'object') {
    Object.assign(doc, update.$set);
  }
  if (update.$inc && typeof update.$inc === 'object') {
    for (const [k, delta] of Object.entries(update.$inc as Record<string, number>)) {
      doc[k] = Number(doc[k] ?? 0) + Number(delta);
    }
  }
  doc.updatedAt = new Date();
}

function createInMemoryHarness() {
  const users: AnyDoc[] = [];
  const studentProfiles: AnyDoc[] = [];
  const ngoProfiles: AnyDoc[] = [];
  const prefs: AnyDoc[] = [];
  const events: AnyDoc[] = [];
  const registrations: AnyDoc[] = [];
  const invitations: AnyDoc[] = [];
  const responses: AnyDoc[] = [];
  const eventUpdates: AnyDoc[] = [];
  const notifications: AnyDoc[] = [];
  const audits: AnyDoc[] = [];

  const hydrate = <T extends mongoose.Model<any>>(Model: T, store: AnyDoc[], row: AnyDoc) => {
    const doc = new Model(row);
    doc._id = row._id;
    // Preserve direct plain fields that Mongoose defaults might alter if undefined
    for (const [k, v] of Object.entries(row)) {
      if (v !== undefined && k !== '_id' && k !== '__v') {
        try {
          (doc as Record<string, unknown>)[k] = v;
        } catch {
          // ignore read-only virtuals
        }
      }
    }
    doc.save = async function () {
      const obj = this.toObject() as AnyDoc;
      const idx = store.findIndex((item) => String(item._id) === String(obj._id));
      if (idx >= 0) store[idx] = {...store[idx], ...obj, updatedAt: new Date()};
      else store.push({...obj, createdAt: obj.createdAt || new Date(), updatedAt: new Date()});
      return this;
    };
    return doc as unknown as AnyDoc;
  };

  const originals = {
    userFindById: User.findById,
    userFind: User.find,
    studentProfileFind: StudentProfile.find,
    studentProfileFindOne: StudentProfile.findOne,
    ngoProfileFind: NgoProfile.find,
    ngoProfileFindOne: NgoProfile.findOne,
    prefFind: StudentPreference.find,
    prefFindOne: StudentPreference.findOne,
    eventFindById: Event.findById,
    eventFind: Event.find,
    eventCreate: Event.create,
    eventFindOneAndUpdate: Event.findOneAndUpdate,
    regFindById: Registration.findById,
    regFindOne: Registration.findOne,
    regFind: Registration.find,
    regCountDocuments: Registration.countDocuments,
    regCreate: Registration.create,
    regFindOneAndUpdate: Registration.findOneAndUpdate,
    regUpdateMany: Registration.updateMany,
    invFindById: EventInvitation.findById,
    invFind: EventInvitation.find,
    invCountDocuments: EventInvitation.countDocuments,
    invCreate: EventInvitation.create,
    respFindOne: EventResponse.findOne,
    respFind: EventResponse.find,
    respCountDocuments: EventResponse.countDocuments,
    respCreate: EventResponse.create,
    updateCreate: EventUpdate.create,
    updateFind: EventUpdate.find,
    updateCountDocuments: EventUpdate.countDocuments,
    notifCreate: Notification.create,
    auditCreate: AuditLog.create,
    attendanceFindOne: Attendance.findOne,
    creditExists: CreditTransaction.exists,
  };

  User.findById = ((id: unknown) =>
    Promise.resolve(users.find((u) => String(u._id) === String(id)) || null)) as typeof User.findById;
  User.find = ((q: Record<string, unknown>) =>
    makeQueryChain(users.filter((u) => matches(u, q)))) as typeof User.find;

  StudentProfile.find = ((q: Record<string, unknown>) =>
    makeQueryChain(studentProfiles.filter((p) => matches(p, q)))) as typeof StudentProfile.find;
  StudentProfile.findOne = ((q: Record<string, unknown>) =>
    makeSingleChain(studentProfiles.find((p) => matches(p, q)) || null)) as typeof StudentProfile.findOne;

  NgoProfile.find = ((q: Record<string, unknown>) =>
    makeQueryChain(ngoProfiles.filter((n) => matches(n, q)))) as typeof NgoProfile.find;
  NgoProfile.findOne = ((q: Record<string, unknown>) =>
    makeSingleChain(ngoProfiles.find((n) => matches(n, q)) || null)) as typeof NgoProfile.findOne;

  StudentPreference.find = ((q: Record<string, unknown>) =>
    makeQueryChain(prefs.filter((p) => matches(p, q)))) as typeof StudentPreference.find;
  StudentPreference.findOne = ((q: Record<string, unknown>) => {
    const found = prefs.find((p) => matches(p, q)) || null;
    return makeSingleChain(found ? hydrate(StudentPreference, prefs, found) : null);
  }) as typeof StudentPreference.findOne;

  Event.findById = ((id: unknown) => {
    const found = events.find((e) => String(e._id) === String(id)) || null;
    return makeSingleChain(found ? hydrate(Event, events, found) : null);
  }) as typeof Event.findById;
  Event.find = ((q: Record<string, unknown>) =>
    makeQueryChain(events.filter((e) => matches(e, q)))) as typeof Event.find;
  Event.create = (async (payload: Record<string, unknown>) => {
    const doc = new Event({...payload, _id: payload._id || new mongoose.Types.ObjectId()});
    await doc.validate();
    const obj = doc.toObject() as AnyDoc;
    events.push({...obj, createdAt: new Date(), updatedAt: new Date()});
    return hydrate(Event, events, events[events.length - 1]);
  }) as typeof Event.create;
  Event.findOneAndUpdate = ((
    filter: Record<string, unknown>,
    update: Record<string, unknown>
  ) => {
    const found = events.find((e) => matches(e, filter)) || null;
    if (!found) return Promise.resolve(null);
    applyUpdate(found, update);
    return Promise.resolve(hydrate(Event, events, found));
  }) as typeof Event.findOneAndUpdate;

  Registration.findById = ((id: unknown) => {
    const found = registrations.find((r) => String(r._id) === String(id)) || null;
    return makeSingleChain(found ? hydrate(Registration, registrations, found) : null);
  }) as typeof Registration.findById;
  Registration.findOne = ((q: Record<string, unknown>) => {
    const found = registrations.find((r) => matches(r, q)) || null;
    return makeSingleChain(found ? hydrate(Registration, registrations, found) : null);
  }) as typeof Registration.findOne;
  Registration.find = ((q: Record<string, unknown>) =>
    makeQueryChain(registrations.filter((r) => matches(r, q)))) as typeof Registration.find;
  Registration.countDocuments = ((q: Record<string, unknown>) =>
    Promise.resolve(registrations.filter((r) => matches(r, q)).length)) as typeof Registration.countDocuments;
  Registration.create = (async (payload: Record<string, unknown>) => {
    const dup = registrations.find(
      (r) =>
        String(r.eventId) === String(payload.eventId) &&
        String(r.studentUserId) === String(payload.studentUserId)
    );
    if (dup) {
      const err = new Error('Duplicate key') as Error & {code: number};
      err.code = 11000;
      throw err;
    }
    const doc = new Registration({...payload, _id: new mongoose.Types.ObjectId()});
    await doc.validate();
    const obj = doc.toObject() as AnyDoc;
    registrations.push({...obj, createdAt: new Date(), updatedAt: new Date()});
    return hydrate(Registration, registrations, registrations[registrations.length - 1]);
  }) as typeof Registration.create;
  Registration.findOneAndUpdate = ((
    filter: Record<string, unknown>,
    update: Record<string, unknown>
  ) => {
    const found = registrations.find((r) => matches(r, filter)) || null;
    if (!found) return Promise.resolve(null);
    applyUpdate(found, update);
    return Promise.resolve(hydrate(Registration, registrations, found));
  }) as typeof Registration.findOneAndUpdate;
  Registration.updateMany = (async (
    filter: Record<string, unknown>,
    update: Record<string, unknown>
  ) => {
    let count = 0;
    for (const row of registrations) {
      if (matches(row, filter)) {
        applyUpdate(row, update);
        count += 1;
      }
    }
    return {modifiedCount: count};
  }) as typeof Registration.updateMany;

  EventInvitation.findById = ((id: unknown) => {
    const found = invitations.find((i) => String(i._id) === String(id)) || null;
    return makeSingleChain(found ? hydrate(EventInvitation, invitations, found) : null);
  }) as typeof EventInvitation.findById;
  EventInvitation.find = ((q: Record<string, unknown>) =>
    makeQueryChain(invitations.filter((i) => matches(i, q)))) as typeof EventInvitation.find;
  EventInvitation.countDocuments = ((q: Record<string, unknown>) =>
    Promise.resolve(invitations.filter((i) => matches(i, q)).length)) as typeof EventInvitation.countDocuments;
  EventInvitation.create = (async (payload: Record<string, unknown>) => {
    const dup = invitations.find(
      (i) =>
        String(i.eventId) === String(payload.eventId) &&
        String(i.studentUserId) === String(payload.studentUserId)
    );
    if (dup) {
      const err = new Error('Duplicate invitation') as Error & {code: number};
      err.code = 11000;
      throw err;
    }
    const doc = new EventInvitation({...payload, _id: new mongoose.Types.ObjectId()});
    await doc.validate();
    const obj = doc.toObject() as AnyDoc;
    invitations.push({...obj, createdAt: new Date(), updatedAt: new Date()});
    return hydrate(EventInvitation, invitations, invitations[invitations.length - 1]);
  }) as typeof EventInvitation.create;

  EventResponse.findOne = ((q: Record<string, unknown>) => {
    const found = responses.find((r) => matches(r, q)) || null;
    return makeSingleChain(found ? hydrate(EventResponse, responses, found) : null);
  }) as typeof EventResponse.findOne;
  EventResponse.find = ((q: Record<string, unknown>) =>
    makeQueryChain(responses.filter((r) => matches(r, q)))) as typeof EventResponse.find;
  EventResponse.countDocuments = ((q: Record<string, unknown>) =>
    Promise.resolve(responses.filter((r) => matches(r, q)).length)) as typeof EventResponse.countDocuments;
  EventResponse.create = (async (payload: Record<string, unknown>) => {
    const doc = new EventResponse({...payload, _id: new mongoose.Types.ObjectId()});
    await doc.validate();
    const obj = doc.toObject() as AnyDoc;
    responses.push({...obj, createdAt: new Date(), updatedAt: new Date()});
    return hydrate(EventResponse, responses, responses[responses.length - 1]);
  }) as typeof EventResponse.create;

  EventUpdate.create = (async (payload: Record<string, unknown>) => {
    const doc = new EventUpdate({...payload, _id: new mongoose.Types.ObjectId()});
    await doc.validate();
    const obj = doc.toObject() as AnyDoc;
    eventUpdates.push({...obj, createdAt: new Date(), updatedAt: new Date()});
    return hydrate(EventUpdate, eventUpdates, eventUpdates[eventUpdates.length - 1]);
  }) as typeof EventUpdate.create;
  EventUpdate.find = ((q: Record<string, unknown>) =>
    makeQueryChain(eventUpdates.filter((u) => matches(u, q)))) as typeof EventUpdate.find;
  EventUpdate.countDocuments = ((q: Record<string, unknown>) =>
    Promise.resolve(eventUpdates.filter((u) => matches(u, q)).length)) as typeof EventUpdate.countDocuments;

  Notification.create = (async (payload: Record<string, unknown>) => {
    const row = {...payload, _id: new mongoose.Types.ObjectId(), createdAt: new Date()};
    notifications.push(row);
    return row;
  }) as typeof Notification.create;
  AuditLog.create = (async (payload: Record<string, unknown>) => {
    const row = {...payload, _id: new mongoose.Types.ObjectId(), createdAt: new Date()};
    audits.push(row);
    return row;
  }) as typeof AuditLog.create;
  Attendance.findOne = (() => makeSingleChain(null)) as typeof Attendance.findOne;
  CreditTransaction.exists = (() => Promise.resolve(null)) as typeof CreditTransaction.exists;

  return {
    users,
    studentProfiles,
    ngoProfiles,
    prefs,
    events,
    registrations,
    invitations,
    responses,
    eventUpdates,
    notifications,
    audits,
    restore() {
      User.findById = originals.userFindById;
      User.find = originals.userFind;
      StudentProfile.find = originals.studentProfileFind;
      StudentProfile.findOne = originals.studentProfileFindOne;
      NgoProfile.find = originals.ngoProfileFind;
      NgoProfile.findOne = originals.ngoProfileFindOne;
      StudentPreference.find = originals.prefFind;
      StudentPreference.findOne = originals.prefFindOne;
      Event.findById = originals.eventFindById;
      Event.find = originals.eventFind;
      Event.create = originals.eventCreate;
      Event.findOneAndUpdate = originals.eventFindOneAndUpdate;
      Registration.findById = originals.regFindById;
      Registration.findOne = originals.regFindOne;
      Registration.find = originals.regFind;
      Registration.countDocuments = originals.regCountDocuments;
      Registration.create = originals.regCreate;
      Registration.findOneAndUpdate = originals.regFindOneAndUpdate;
      Registration.updateMany = originals.regUpdateMany;
      EventInvitation.findById = originals.invFindById;
      EventInvitation.find = originals.invFind;
      EventInvitation.countDocuments = originals.invCountDocuments;
      EventInvitation.create = originals.invCreate;
      EventResponse.findOne = originals.respFindOne;
      EventResponse.find = originals.respFind;
      EventResponse.countDocuments = originals.respCountDocuments;
      EventResponse.create = originals.respCreate;
      EventUpdate.create = originals.updateCreate;
      EventUpdate.find = originals.updateFind;
      EventUpdate.countDocuments = originals.updateCountDocuments;
      Notification.create = originals.notifCreate;
      AuditLog.create = originals.auditCreate;
      Attendance.findOne = originals.attendanceFindOne;
      CreditTransaction.exists = originals.creditExists;
    },
  };
}

function startTestServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/events', eventRouter);
  app.use('/api/student', studentRouter);
  app.use('/api/ngo', ngoRouter);
  app.use((err: Error & {statusCode?: number}, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.statusCode || 500).json({success: false, error: err.message});
  });
  const server = http.createServer(app);
  return new Promise<{baseUrl: string; close: () => Promise<void>}>((resolve) => {
    server.listen(0, () => {
      const addr = server.address() as {port: number};
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}/api`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

function makeToken(userId: mongoose.Types.ObjectId, role: 'student' | 'ngo') {
  return jwt.sign(
    {userId: String(userId), role, scope: 'full', tokenVersion: 0},
    env.jwtSecret
  );
}

test('Phase 4: auto-invitations on publish prevent duplicates and skip ineligible/already-registered students', async () => {
  const prevSecret = env.jwtSecret;
  const prevReady = mongoose.connection.readyState;
  env.jwtSecret = 'test-phase4-jwt-secret-key-123456';
  Object.defineProperty(mongoose.connection, 'readyState', {value: 1, configurable: true});

  const h = createInMemoryHarness();
  const ngoId = new mongoose.Types.ObjectId();
  const eligibleId = new mongoose.Types.ObjectId();
  const ineligibleId = new mongoose.Types.ObjectId();
  const alreadyRegId = new mongoose.Types.ObjectId();

  h.users.push(
    {_id: ngoId, email: 'ngo@org.org', role: 'ngo', status: 'approved', tokenVersion: 0, mustChangePassword: false},
    {_id: eligibleId, email: 'elig@uni.edu', role: 'student', status: 'approved', uniquePlatformId: 'VOL-001', tokenVersion: 0, mustChangePassword: false},
    {_id: ineligibleId, email: 'inelig@uni.edu', role: 'student', status: 'approved', uniquePlatformId: 'VOL-002', tokenVersion: 0, mustChangePassword: false},
    {_id: alreadyRegId, email: 'reg@uni.edu', role: 'student', status: 'approved', uniquePlatformId: 'VOL-003', tokenVersion: 0, mustChangePassword: false}
  );
  h.studentProfiles.push(
    {_id: new mongoose.Types.ObjectId(), userId: eligibleId, fullName: 'Eligible Student', department: 'CSE', yearOfStudy: '3rd Year', institution: 'VIT', skills: ['Teaching'], totalCredits: 10},
    {_id: new mongoose.Types.ObjectId(), userId: ineligibleId, fullName: 'Ineligible Student', department: 'Civil', yearOfStudy: '1st Year', institution: 'Other', skills: ['Teaching'], totalCredits: 0},
    {_id: new mongoose.Types.ObjectId(), userId: alreadyRegId, fullName: 'Already Reg Student', department: 'CSE', yearOfStudy: '3rd Year', institution: 'VIT', skills: ['Teaching'], totalCredits: 5}
  );
  h.prefs.push(
    {_id: new mongoose.Types.ObjectId(), studentUserId: eligibleId, preferredCategories: ['Education'], qualifications: ['First Aid'], preferredLocations: ['Hyderabad'], preferredDays: ['saturday'], preferredTimings: ['morning'], volunteeringMode: 'offline'},
    {_id: new mongoose.Types.ObjectId(), studentUserId: ineligibleId, preferredCategories: ['Education'], qualifications: [], preferredLocations: ['Hyderabad']},
    {_id: new mongoose.Types.ObjectId(), studentUserId: alreadyRegId, preferredCategories: ['Education'], qualifications: ['First Aid'], preferredLocations: ['Hyderabad'], preferredDays: ['saturday'], preferredTimings: ['morning'], volunteeringMode: 'offline'}
  );

  const srv = await startTestServer();
  try {
    const ngoToken = makeToken(ngoId, 'ngo');
    // Create draft first
    const createRes = await fetch(`${srv.baseUrl}/ngo/events`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${ngoToken}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({
        title: 'Community Literacy Bootcamp',
        description: 'Weekend mentoring program for school students.',
        category: 'Education',
        sector: 'Education',
        location: 'Hyderabad',
        isRemote: false,
        startDate: '2027-06-05T09:00:00Z',
        endDate: '2027-06-05T13:00:00Z',
        registrationDeadline: '2027-06-04T23:59:00Z',
        maxVolunteers: 10,
        minVolunteers: 5,
        creditAwardMode: 'per_event',
        creditsOffered: 10,
        maxCreditsPerEvent: 10,
        requiredSkills: ['Teaching'],
        requiredQualifications: ['First Aid'],
        eligibilityCriteria: {departments: ['CSE'], yearsOfStudy: ['3rd Year'], institutions: ['VIT']},
        status: 'draft',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(h.invitations.length, 0);

    // Pre-register alreadyRegId before publish
    h.registrations.push({
      _id: new mongoose.Types.ObjectId(),
      eventId: new mongoose.Types.ObjectId(created.event._id),
      studentUserId: alreadyRegId,
      status: 'approved',
      registeredAt: new Date(),
    });

    // Publish event -> auto-generates invitation ONLY for eligibleId
    const pubRes = await fetch(`${srv.baseUrl}/ngo/events/${created.event._id}/publish`, {
      method: 'PATCH',
      headers: {Authorization: `Bearer ${ngoToken}`, 'Content-Type': 'application/json'},
    });
    assert.equal(pubRes.status, 200);
    const pubData = await pubRes.json();
    assert.equal(pubData.autoInvitedCount, 1);
    assert.equal(h.invitations.length, 1);
    assert.equal(String(h.invitations[0].studentUserId), String(eligibleId));
    assert.equal(h.invitations[0].status, 'unanswered');
    assert.ok(Number(h.invitations[0].matchScore) > 0);
    assert.ok((h.invitations[0].matchReasons as string[]).length > 0);
    // Phase 5 dispatches an in-app invitation notification for the invited student,
    // and strict scheduling also sends an Applications Opened notification to the NGO
    const inviteNotifications = h.notifications.filter((n) => n.type === 'invitation');
    assert.equal(inviteNotifications.length, 1);
    assert.equal(String(inviteNotifications[0].recipientUserId), String(eligibleId));
    assert.ok(
      h.notifications.some(
        (n) => String(n.title).startsWith('Applications Opened:') && String(n.recipientUserId) === String(ngoId)
      )
    );

    // Running another round skips duplicates
    const round2 = await generateInvitationsForEvent({
      event: new Event(h.events[0]) as any,
      source: 'shortage_followup',
    });
    assert.equal(round2.invitedCount, 0);
    assert.equal(h.invitations.length, 1);
  } finally {
    await srv.close();
    h.restore();
    env.jwtSecret = prevSecret;
    Object.defineProperty(mongoose.connection, 'readyState', {value: prevReady, configurable: true});
  }
});

test('Phase 4: YES/NO/MAYBE responses maintain history, respect privacy, and stay decoupled from Registration', async () => {
  const prevSecret = env.jwtSecret;
  const prevReady = mongoose.connection.readyState;
  env.jwtSecret = 'test-phase4-jwt-secret-key-123456';
  Object.defineProperty(mongoose.connection, 'readyState', {value: 1, configurable: true});

  const h = createInMemoryHarness();
  const ngoId = new mongoose.Types.ObjectId();
  const otherNgoId = new mongoose.Types.ObjectId();
  const studentAId = new mongoose.Types.ObjectId();
  const studentBId = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();
  const invId = new mongoose.Types.ObjectId();

  h.users.push(
    {_id: ngoId, email: 'ngo@org.org', role: 'ngo', status: 'approved', tokenVersion: 0, mustChangePassword: false},
    {_id: otherNgoId, email: 'other@org.org', role: 'ngo', status: 'approved', tokenVersion: 0, mustChangePassword: false},
    {_id: studentAId, email: 'a@uni.edu', role: 'student', status: 'approved', uniquePlatformId: 'VOL-A', tokenVersion: 0, mustChangePassword: false},
    {_id: studentBId, email: 'b@uni.edu', role: 'student', status: 'approved', uniquePlatformId: 'VOL-B', tokenVersion: 0, mustChangePassword: false}
  );
  h.studentProfiles.push(
    {_id: new mongoose.Types.ObjectId(), userId: studentAId, fullName: 'Student A', department: 'CSE', yearOfStudy: '3rd Year', institution: 'VIT', skills: ['Python'], totalCredits: 12}
  );
  h.prefs.push({
    _id: new mongoose.Types.ObjectId(),
    studentUserId: studentAId,
    preferredCategories: ['Education'],
    allowMaybeReminders: true,
    notificationPreferences: {
      frequency: 'daily',
      pausePromotional: false,
      emailEnabled: true,
      quietHours: {enabled: true, startHour: 22, endHour: 7, timezone: 'UTC'},
    },
  });
  h.events.push({
    _id: eventId,
    ngoUserId: ngoId,
    title: 'After-School Coding Club',
    description: 'Help high schoolers learn programming fundamentals.',
    category: 'Education',
    location: 'Hyderabad',
    isRemote: false,
    startDate: new Date('2027-06-12T09:00:00Z'),
    endDate: new Date('2027-06-12T13:00:00Z'),
    registrationDeadline: new Date('2027-06-11T23:59:00Z'),
    maxVolunteers: 10,
    registeredCount: 0,
    creditAwardMode: 'per_event',
    creditsOffered: 10,
    maxCreditsPerEvent: 10,
    status: 'published',
    waitlistEnabled: true,
  });
  h.invitations.push({
    _id: invId,
    eventId,
    studentUserId: studentAId,
    ngoUserId: ngoId,
    matchScore: 88,
    matchBreakdown: {categoryScore: 30, skillsScore: 25, locationScore: 15, modeScore: 10, scheduleScore: 8, historyAdjustment: 0},
    matchReasons: ['Matches Education'],
    status: 'unanswered',
    round: 1,
    source: 'auto_publish',
    reminderAllowed: false,
    invitedAt: new Date(),
    expiresAt: new Date('2027-06-11T23:59:00Z'),
  });

  const srv = await startTestServer();
  try {
    const tokenA = makeToken(studentAId, 'student');
    const tokenB = makeToken(studentBId, 'student');
    const ngoToken = makeToken(ngoId, 'ngo');
    const otherNgoToken = makeToken(otherNgoId, 'ngo');

    // Cross-student RBAC block
    const crossResp = await fetch(`${srv.baseUrl}/student/invitations/${invId}/respond`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${tokenB}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({response: 'yes'}),
    });
    assert.equal(crossResp.status, 403);

    // 1. NO with decline reason -> never removes explicit preferredCategories
    const noRes = await fetch(`${srv.baseUrl}/student/invitations/${invId}/respond`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({response: 'no', declineReason: 'date_timing_conflict', declineNote: 'Exam day'}),
    });
    assert.equal(noRes.status, 200);
    assert.deepEqual(h.prefs[0].preferredCategories, ['Education']);
    assert.equal(h.registrations.length, 0);

    // 2. Change to MAYBE with reminderRequested
    const maybeRes = await fetch(`${srv.baseUrl}/student/invitations/${invId}/respond`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({response: 'maybe', reminderRequested: true}),
    });
    assert.equal(maybeRes.status, 200);
    const maybeData = await maybeRes.json();
    assert.equal(maybeData.invitation.reminderAllowed, true);
    assert.equal(maybeData.response.history.length, 1);
    assert.equal(maybeData.response.history[0].response, 'no');

    // 3. Change to YES -> still NO Registration created & registeredCount stays 0
    const yesRes = await fetch(`${srv.baseUrl}/student/invitations/${invId}/respond`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({response: 'yes'}),
    });
    assert.equal(yesRes.status, 200);
    const yesData = await yesRes.json();
    assert.ok(String(yesData.nextStep).includes('/register'));
    assert.equal(yesData.response.history.length, 2);
    assert.equal(h.registrations.length, 0);
    assert.equal(h.events[0].registeredCount, 0);

    // Cross-NGO block
    const crossNgoRes = await fetch(`${srv.baseUrl}/ngo/events/${eventId}/invitations`, {
      headers: {Authorization: `Bearer ${otherNgoToken}`},
    });
    assert.equal(crossNgoRes.status, 403);

    // Owner NGO gets aggregated summary & NEVER receives private student preferences or quiet hours
    const ngoListRes = await fetch(`${srv.baseUrl}/ngo/events/${eventId}/invitations`, {
      headers: {Authorization: `Bearer ${ngoToken}`},
    });
    assert.equal(ngoListRes.status, 200);
    const ngoData = await ngoListRes.json();
    assert.equal(ngoData.summary.statusCounts.yes, 1);
    const serialized = JSON.stringify(ngoData);
    assert.equal(serialized.includes('quietHours'), false);
    assert.equal(serialized.includes('preferredCategories'), false);
    assert.equal(serialized.includes('history'), false);

    // Student engagement history contains student A's own responses
    const histRes = await fetch(`${srv.baseUrl}/student/engagement-history`, {
      headers: {Authorization: `Bearer ${tokenA}`},
    });
    assert.equal(histRes.status, 200);
    const histData = await histRes.json();
    assert.equal(histData.responses.length, 1);
    assert.equal(histData.responses[0].history.length, 2);
  } finally {
    await srv.close();
    h.restore();
    env.jwtSecret = prevSecret;
    Object.defineProperty(mongoose.connection, 'readyState', {value: prevReady, configurable: true});
  }
});

test('Phase 4: waitlist FIFO overflow, legacy 409, cancellation seat offer, expiry advance, and concurrent accept safety', async () => {
  const prevSecret = env.jwtSecret;
  const prevReady = mongoose.connection.readyState;
  env.jwtSecret = 'test-phase4-jwt-secret-key-123456';
  Object.defineProperty(mongoose.connection, 'readyState', {value: 1, configurable: true});

  const h = createInMemoryHarness();
  const ngoId = new mongoose.Types.ObjectId();
  const sApproved = new mongoose.Types.ObjectId();
  const sWait1 = new mongoose.Types.ObjectId();
  const sWait2 = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();
  const regApprovedId = new mongoose.Types.ObjectId();

  h.users.push(
    {_id: ngoId, email: 'ngo@org.org', role: 'ngo', status: 'approved', tokenVersion: 0, mustChangePassword: false},
    {_id: sApproved, email: 'app@uni.edu', role: 'student', status: 'approved', tokenVersion: 0, mustChangePassword: false},
    {_id: sWait1, email: 'w1@uni.edu', role: 'student', status: 'approved', tokenVersion: 0, mustChangePassword: false},
    {_id: sWait2, email: 'w2@uni.edu', role: 'student', status: 'approved', tokenVersion: 0, mustChangePassword: false}
  );
  h.studentProfiles.push(
    {_id: new mongoose.Types.ObjectId(), userId: sApproved, fullName: 'Approved', department: 'CSE', yearOfStudy: '3rd Year', institution: 'VIT', skills: []},
    {_id: new mongoose.Types.ObjectId(), userId: sWait1, fullName: 'Wait 1', department: 'CSE', yearOfStudy: '3rd Year', institution: 'VIT', skills: []},
    {_id: new mongoose.Types.ObjectId(), userId: sWait2, fullName: 'Wait 2', department: 'CSE', yearOfStudy: '3rd Year', institution: 'VIT', skills: []}
  );
  h.events.push({
    _id: eventId,
    ngoUserId: ngoId,
    title: 'Single Seat Health Camp',
    description: 'Tight capacity camp to verify atomic waitlist promotion.',
    category: 'Healthcare awareness',
    location: 'Pune',
    isRemote: false,
    startDate: new Date('2027-07-01T09:00:00Z'),
    endDate: new Date('2027-07-01T13:00:00Z'),
    registrationDeadline: new Date('2027-06-30T23:59:00Z'),
    maxVolunteers: 1,
    registeredCount: 1,
    creditAwardMode: 'per_event',
    creditsOffered: 5,
    maxCreditsPerEvent: 5,
    waitlistEnabled: true,
    status: 'published',
  });
  h.registrations.push({
    _id: regApprovedId,
    eventId,
    studentUserId: sApproved,
    status: 'approved',
    registeredAt: new Date(),
  });

  const srv = await startTestServer();
  try {
    const tApproved = makeToken(sApproved, 'student');
    const tWait1 = makeToken(sWait1, 'student');
    const tWait2 = makeToken(sWait2, 'student');

    // Legacy contract preserved: full event WITHOUT joinWaitlist returns 409
    const legacyFull = await fetch(`${srv.baseUrl}/events/${eventId}/register`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${tWait1}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({motivationNote: 'Please add me'}),
    });
    assert.equal(legacyFull.status, 409);
    const legacyJson = await legacyFull.json();
    assert.equal(legacyJson.code, 'EVENT_FULL');
    assert.equal(legacyJson.waitlistAvailable, true);

    // Explicit waitlist join -> FIFO positions #1 and #2
    const w1Res = await fetch(`${srv.baseUrl}/events/${eventId}/register`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${tWait1}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({joinWaitlist: true}),
    });
    assert.equal(w1Res.status, 201);
    const w1Data = await w1Res.json();
    assert.equal(w1Data.waitlisted, true);
    assert.equal(w1Data.waitlistPosition, 1);

    const w2Res = await fetch(`${srv.baseUrl}/events/${eventId}/register`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${tWait2}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({joinWaitlist: true}),
    });
    assert.equal(w2Res.status, 201);
    const w2Data = await w2Res.json();
    assert.equal(w2Data.waitlistPosition, 2);

    // Approved student cancels -> seat offered to Wait 1
    const cancelRes = await fetch(`${srv.baseUrl}/student/registrations/${regApprovedId}/cancel`, {
      method: 'PATCH',
      headers: {Authorization: `Bearer ${tApproved}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({cancellationReason: 'Schedule clash'}),
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(h.events[0].registeredCount, 0);

    const w1Row = h.registrations.find((r) => String(r.studentUserId) === String(sWait1))!;
    assert.ok(w1Row.seatOfferedAt);
    assert.ok(w1Row.seatOfferExpiresAt);

    // Simulate Wait 1 offer expiring -> next offer clears stale offer & offers Wait 2
    w1Row.seatOfferExpiresAt = new Date(Date.now() - 60_000);
    const promo = await offerNextWaitlistedSeat({eventId});
    assert.equal(promo.expiredClearedCount, 1);
    assert.equal(String(promo.offeredRegistration?.studentUserId), String(sWait2));

    // Concurrent accept attempts on Wait 2 (and Wait 1 stale): only 1 seat can ever be claimed
    const results = await Promise.allSettled([
      acceptWaitlistSeatOffer({registrationId: String(w2Data.registration._id), studentUserId: sWait2}),
      acceptWaitlistSeatOffer({registrationId: String(w2Data.registration._id), studentUserId: sWait2}),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(h.events[0].registeredCount, 1);
  } finally {
    await srv.close();
    h.restore();
    env.jwtSecret = prevSecret;
    Object.defineProperty(mongoose.connection, 'readyState', {value: prevReady, configurable: true});
  }
});

test('Phase 4: shortage report, deadline extension, safe capacity adjustment, and EventUpdate change tracking', async () => {
  const prevSecret = env.jwtSecret;
  const prevReady = mongoose.connection.readyState;
  env.jwtSecret = 'test-phase4-jwt-secret-key-123456';
  Object.defineProperty(mongoose.connection, 'readyState', {value: 1, configurable: true});

  const h = createInMemoryHarness();
  const ngoId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();
  const eventId = new mongoose.Types.ObjectId();

  h.users.push(
    {_id: ngoId, email: 'ngo@org.org', role: 'ngo', status: 'approved', tokenVersion: 0, mustChangePassword: false},
    {_id: studentId, email: 's@uni.edu', role: 'student', status: 'approved', tokenVersion: 0, mustChangePassword: false}
  );
  h.studentProfiles.push({
    _id: new mongoose.Types.ObjectId(),
    userId: studentId,
    fullName: 'Matched Student',
    department: 'CSE',
    yearOfStudy: '3rd Year',
    institution: 'VIT',
    skills: ['Logistics'],
  });
  h.prefs.push({
    _id: new mongoose.Types.ObjectId(),
    studentUserId: studentId,
    preferredCategories: ['Disaster relief'],
    preferredLocations: ['Chennai'],
    volunteeringMode: 'both',
  });
  h.events.push({
    _id: eventId,
    ngoUserId: ngoId,
    title: 'Flood Relief Logistics Drive',
    description: 'Pack and organize essential relief kits.',
    category: 'Disaster relief',
    location: 'Chennai',
    isRemote: false,
    startDate: new Date('2027-08-10T09:00:00Z'),
    endDate: new Date('2027-08-10T17:00:00Z'),
    registrationDeadline: new Date('2027-08-05T23:59:00Z'),
    maxVolunteers: 10,
    minVolunteers: 6,
    registeredCount: 3,
    creditAwardMode: 'per_event',
    creditsOffered: 12,
    maxCreditsPerEvent: 12,
    requiredSkills: ['Logistics'],
    status: 'published',
  });

  const srv = await startTestServer();
  try {
    const ngoToken = makeToken(ngoId, 'ngo');

    // Shortage report detects shortfall and uninvited eligible student
    const shortRes = await fetch(`${srv.baseUrl}/ngo/events/${eventId}/shortage`, {
      headers: {Authorization: `Bearer ${ngoToken}`},
    });
    assert.equal(shortRes.status, 200);
    const shortData = await shortRes.json();
    assert.equal(shortData.shortage.isShortage, true);
    assert.equal(shortData.shortage.belowMinVolunteers, true);
    assert.equal(shortData.shortage.minShortfall, 3);
    assert.equal(shortData.shortage.uninvitedEligibleCount, 1);

    // Trigger targeted recruitment
    const targetRes = await fetch(`${srv.baseUrl}/ngo/events/${eventId}/invitations/send-targeted`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${ngoToken}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({}),
    });
    assert.equal(targetRes.status, 200);
    const targetData = await targetRes.json();
    assert.equal(targetData.invitedCount, 1);
    assert.equal(h.events[0].isRecruitingShortage, true);

    // Extend deadline -> records EventUpdate
    const extRes = await fetch(`${srv.baseUrl}/ngo/events/${eventId}/deadline`, {
      method: 'PATCH',
      headers: {Authorization: `Bearer ${ngoToken}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({registrationDeadline: '2027-08-08T23:59:00Z'}),
    });
    assert.equal(extRes.status, 200);

    // Reject capacity reduction below registeredCount (3)
    const badCap = await fetch(`${srv.baseUrl}/ngo/events/${eventId}/capacity`, {
      method: 'PATCH',
      headers: {Authorization: `Bearer ${ngoToken}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({maxVolunteers: 2}),
    });
    assert.equal(badCap.status, 400);

    // Valid capacity adjustment -> records EventUpdate
    const goodCap = await fetch(`${srv.baseUrl}/ngo/events/${eventId}/capacity`, {
      method: 'PATCH',
      headers: {Authorization: `Bearer ${ngoToken}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({maxVolunteers: 8, minVolunteers: 4}),
    });
    assert.equal(goodCap.status, 200);

    // Location update via PATCH /ngo/events/:eventId -> records location_change EventUpdate
    const locRes = await fetch(`${srv.baseUrl}/ngo/events/${eventId}`, {
      method: 'PATCH',
      headers: {Authorization: `Bearer ${ngoToken}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({location: 'Velachery Community Hall'}),
    });
    assert.equal(locRes.status, 200);

    // Cancel event -> records cancelled EventUpdate
    const cancelRes = await fetch(`${srv.baseUrl}/ngo/events/${eventId}/cancel`, {
      method: 'PATCH',
      headers: {Authorization: `Bearer ${ngoToken}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({cancellationReason: 'Severe weather warning'}),
    });
    assert.equal(cancelRes.status, 200);

    // Verify full EventUpdate history
    const updRes = await fetch(`${srv.baseUrl}/ngo/events/${eventId}/updates`, {
      headers: {Authorization: `Bearer ${ngoToken}`},
    });
    assert.equal(updRes.status, 200);
    const updData = await updRes.json();
    const types = updData.updates.map((u: {changeType: string}) => u.changeType);
    assert.ok(types.includes('deadline_extended'));
    assert.ok(types.includes('capacity_adjusted'));
    assert.ok(types.includes('location_change'));
    assert.ok(types.includes('cancelled'));
  } finally {
    await srv.close();
    h.restore();
    env.jwtSecret = prevSecret;
    Object.defineProperty(mongoose.connection, 'readyState', {value: prevReady, configurable: true});
  }
});
