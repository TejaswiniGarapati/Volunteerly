import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';
import mongoose from 'mongoose';
import {env} from '../backend/config/env.ts';
import {signSessionToken} from '../backend/middleware/auth.ts';
import {globalErrorHandler} from '../backend/middleware/errorHandler.ts';
import {AuditLog} from '../backend/models/AuditLog.ts';
import {McaDatasetImport} from '../backend/models/McaDatasetImport.ts';
import {McaDatasetRecord} from '../backend/models/McaDatasetRecord.ts';
import {User} from '../backend/models/User.ts';
import adminRoutes from '../backend/routes/adminRoutes.ts';
import {runMultiSourceNgoVerification} from '../backend/services/verification/verificationOrchestrator.ts';
import {evaluateNgoApprovalPolicy} from '../backend/utils/verificationPolicy.ts';

interface MemDoc extends Record<string, unknown> {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
  save?: () => Promise<MemDoc>;
}

function makeChain<T extends MemDoc>(rows: T[]) {
  let result = [...rows];
  const chain = {
    select(_proj: string) {
      return chain;
    },
    session(_s: unknown) {
      return chain;
    },
    sort(spec: Record<string, 1 | -1>) {
      const [field, dir] = Object.entries(spec)[0] || ['createdAt', -1];
      result = [...result].sort((a, b) => {
        const av =
          a[field] instanceof Date
            ? (a[field] as Date).getTime()
            : String(a[field] ?? '');
        const bv =
          b[field] instanceof Date
            ? (b[field] as Date).getTime()
            : String(b[field] ?? '');
        if (av === bv) return 0;
        return dir === -1 ? (av < bv ? 1 : -1) : av > bv ? 1 : -1;
      });
      return chain;
    },
    limit(n: number) {
      result = result.slice(0, n);
      return chain;
    },
    lean() {
      return Promise.resolve(result.map((r) => ({...r})));
    },
    then<TResult1 = T[], TResult2 = never>(
      onfulfilled?: ((value: T[]) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(result).then(onfulfilled, onrejected);
    },
  };
  return chain;
}

function makeSingleChain<T extends MemDoc>(doc: T | null) {
  return {
    sort: () => makeSingleChain(doc),
    session: () => makeSingleChain(doc),
    lean: async () => (doc ? {...doc} : null),
    then<TResult1 = T | null, TResult2 = never>(
      onfulfilled?: ((value: T | null) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(doc).then(onfulfilled, onrejected);
    },
  };
}

function matchesFilter(
  doc: Record<string, unknown>,
  filter: Record<string, unknown>
): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = doc[key];
    if (expected && typeof expected === 'object' && !(expected instanceof mongoose.Types.ObjectId)) {
      const ops = expected as Record<string, unknown>;
      if ('$in' in ops && Array.isArray(ops.$in)) {
        return ops.$in.map((v) => String(v)).includes(String(actual));
      }
      if ('$ne' in ops) {
        return String(actual) !== String(ops.$ne);
      }
    }
    if (expected === null || expected === undefined) {
      return actual === null || actual === undefined;
    }
    return String(actual) === String(expected);
  });
}

async function setupMcaHarness(t: test.TestContext) {
  const users: MemDoc[] = [];
  const imports: MemDoc[] = [];
  const records: MemDoc[] = [];
  const auditLogs: MemDoc[] = [];

  const adminId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();

  const attachSave = (collection: MemDoc[], doc: MemDoc): MemDoc => {
    doc.save = async () => {
      doc.updatedAt = new Date();
      const idx = collection.findIndex((d) => String(d._id) === String(doc._id));
      if (idx >= 0) collection[idx] = doc;
      return doc;
    };
    return doc;
  };

  users.push(
    attachSave(users, {
      _id: adminId,
      email: 'admin@volunteerly.test',
      role: 'admin',
      status: 'approved',
      mustChangePassword: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    attachSave(users, {
      _id: studentId,
      email: 'student@volunteerly.test',
      role: 'student',
      status: 'approved',
      mustChangePassword: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  );

  const origReadyDesc = Object.getOwnPropertyDescriptor(
    mongoose.connection,
    'readyState'
  );
  Object.defineProperty(mongoose.connection, 'readyState', {
    get: () => 1,
    configurable: true,
  });

  const origJwt = env.jwtSecret;
  const origApiKey = env.dataGovIn.apiKey;
  const origResourceId = env.dataGovIn.mcaResourceId;
  env.jwtSecret = 'mca_step3_isolated_test_jwt_secret';

  t.mock.method(User, 'findById', async (id: unknown) => {
    return users.find((u) => String(u._id) === String(id)) || null;
  });

  t.mock.method(McaDatasetImport, 'create', async (payload: Record<string, unknown>) => {
    const modelDoc = new McaDatasetImport(payload);
    await modelDoc.validate();
    const obj = attachSave(imports, modelDoc.toObject() as unknown as MemDoc);
    obj.createdAt = new Date(Date.now() + imports.length);
    obj.updatedAt = obj.createdAt;
    imports.push(obj);
    return obj;
  });
  t.mock.method(McaDatasetImport, 'find', (filter: Record<string, unknown>) => {
    return makeChain(imports.filter((d) => matchesFilter(d, filter)));
  });
  t.mock.method(McaDatasetImport, 'findById', (id: unknown) => {
    const found = imports.find((d) => String(d._id) === String(id)) || null;
    return makeSingleChain(found);
  });
  t.mock.method(McaDatasetImport, 'findOne', (filter: Record<string, unknown>) => {
    const found = imports.find((d) => matchesFilter(d, filter)) || null;
    return makeSingleChain(found);
  });

  t.mock.method(
    McaDatasetRecord,
    'insertMany',
    async (docs: Array<Record<string, unknown>>) => {
      const created: MemDoc[] = [];
      for (const payload of docs) {
        const modelDoc = new McaDatasetRecord(payload);
        await modelDoc.validate();
        const obj = modelDoc.toObject() as unknown as MemDoc;
        // Enforce { importId, cinNormalized } unique invariant
        const dupInBatch = records.some(
          (r) =>
            String(r.importId) === String(obj.importId) &&
            r.cinNormalized === obj.cinNormalized
        );
        if (dupInBatch) {
          throw new Error(`E11000 duplicate key in batch for ${String(obj.cinNormalized)}`);
        }
        obj.createdAt = new Date();
        obj.updatedAt = new Date();
        records.push(obj);
        created.push(obj);
      }
      return created;
    }
  );
  t.mock.method(McaDatasetRecord, 'find', (filter: Record<string, unknown>) => {
    return makeChain(records.filter((r) => matchesFilter(r, filter)));
  });
  t.mock.method(McaDatasetRecord, 'findOne', (filter: Record<string, unknown>) => {
    const matched = records
      .filter((r) => matchesFilter(r, filter))
      .sort(
        (a, b) =>
          new Date(String(b.datasetDate)).getTime() -
          new Date(String(a.datasetDate)).getTime()
      );
    return makeSingleChain(matched[0] || null);
  });
  t.mock.method(
    McaDatasetRecord,
    'countDocuments',
    async (filter: Record<string, unknown>) => {
      return records.filter((r) => matchesFilter(r, filter)).length;
    }
  );
  t.mock.method(
    McaDatasetRecord,
    'updateMany',
    async (filter: Record<string, unknown>, update: {$set?: Record<string, unknown>}) => {
      let modifiedCount = 0;
      for (const rec of records) {
        if (!matchesFilter(rec, filter)) continue;
        if (update.$set) {
          for (const [k, v] of Object.entries(update.$set)) {
            if (k === 'isActive' && v === true) {
              // Enforce partial unique index { cinNormalized: 1 } where isActive: true
              const conflict = records.some(
                (other) =>
                  other._id !== rec._id &&
                  other.isActive === true &&
                  other.cinNormalized === rec.cinNormalized
              );
              if (conflict) {
                throw new Error(
                  `E11000 partial unique active CIN violation for ${String(rec.cinNormalized)}`
                );
              }
            }
            rec[k] = v;
          }
        }
        rec.updatedAt = new Date();
        modifiedCount++;
      }
      return {modifiedCount};
    }
  );
  t.mock.method(
    McaDatasetRecord,
    'deleteMany',
    async (filter: Record<string, unknown>) => {
      let deletedCount = 0;
      for (let i = records.length - 1; i >= 0; i--) {
        if (matchesFilter(records[i], filter)) {
          records.splice(i, 1);
          deletedCount++;
        }
      }
      return {deletedCount};
    }
  );

  t.mock.method(AuditLog, 'create', async (payload: Record<string, unknown>) => {
    const doc: MemDoc = {
      _id: new mongoose.Types.ObjectId(),
      createdAt: new Date(Date.now() + auditLogs.length),
      updatedAt: new Date(),
      ...payload,
    };
    auditLogs.push(doc);
    return doc;
  });

  // Trigger recoverable batch path by returning IllegalOperation if startSession is called without replica set
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async () => {
      const err = new Error(
        'Transaction numbers are only allowed on a replica set member or mongos'
      ) as Error & {code?: number};
      err.code = 20;
      throw err;
    },
    endSession: async () => undefined,
  }));

  const app = express();
  app.use(express.json({limit: '1mb'}));
  app.use(cookieParser());
  app.use('/api/admin', adminRoutes);
  app.use(globalErrorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const adminToken = signSessionToken({
    userId: String(adminId),
    role: 'admin',
    scope: 'full',
  });
  const studentToken = signSessionToken({
    userId: String(studentId),
    role: 'student',
    scope: 'full',
  });

  const cleanup = async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    if (origReadyDesc) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
    } else {
      delete (mongoose.connection as unknown as {readyState?: number}).readyState;
    }
    env.jwtSecret = origJwt;
    env.dataGovIn.apiKey = origApiKey;
    env.dataGovIn.mcaResourceId = origResourceId;
  };

  return {
    baseUrl,
    adminToken,
    studentToken,
    store: {imports, records, auditLogs},
    cleanup,
  };
}

function buildDatasetFormData(params: {
  content: string | Uint8Array;
  fileName: string;
  mimeType: string;
  sourceUrl?: string;
  datasetDate?: string;
  downloadedAt?: string;
  coverage?: string;
}) {
  const fd = new FormData();
  const payload =
    typeof params.content === 'string'
      ? new Blob([params.content], {type: params.mimeType})
      : new Blob([Buffer.from(params.content)], {type: params.mimeType});
  fd.append('dataset', payload, params.fileName);
  fd.append(
    'sourceUrl',
    params.sourceUrl || 'https://www.data.gov.in/catalog/company-master-data'
  );
  fd.append('datasetDate', params.datasetDate || '2026-11-15');
  fd.append('downloadedAt', params.downloadedAt || '2026-11-16');
  fd.append('coverage', params.coverage || 'All India');
  return fd;
}

test('McaDatasetImport & McaDatasetRecord schemas declare expected unique and query indexes', () => {
  const importIndexes = McaDatasetImport.schema.indexes();
  assert.ok(
    importIndexes.some(([keys]) => keys.status === 1 && keys.datasetDate === -1)
  );
  assert.ok(importIndexes.some(([keys]) => keys.importedAt === -1));

  const recordIndexes = McaDatasetRecord.schema.indexes();
  assert.ok(
    recordIndexes.some(
      ([keys, opts]) =>
        keys.importId === 1 && keys.cinNormalized === 1 && opts?.unique === true
    )
  );
  assert.ok(
    recordIndexes.some(
      ([keys, opts]) =>
        keys.cinNormalized === 1 &&
        opts?.unique === true &&
        (opts?.partialFilterExpression as Record<string, unknown>)?.isActive === true
    )
  );
  assert.ok(
    recordIndexes.some(
      ([keys]) => keys.cinNormalized === 1 && keys.datasetDate === -1
    )
  );
  assert.ok(
    recordIndexes.some(([keys]) => keys.companyNameNormalized === 1)
  );
});

test('MCA dataset import rejects unauthorized actors, invalid file formats, disguised binaries, and missing required columns', async (t) => {
  const ctx = await setupMcaHarness(t);

  try {
    // 1. Admin authorization enforcement
    const unauth = await fetch(`${ctx.baseUrl}/api/admin/mca-datasets/imports`);
    assert.equal(unauth.status, 401);

    const studentUpload = await fetch(`${ctx.baseUrl}/api/admin/mca-datasets/import`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${ctx.studentToken}`},
      body: buildDatasetFormData({
        content: 'CIN,CompanyName,CompanyStatus\nU85300DL2021NPL381234,A,Active',
        fileName: 'valid.csv',
        mimeType: 'text/csv',
      }),
    });
    assert.equal(studentUpload.status, 403);

    // 2. Disallowed extension (.pdf)
    const badExt = await fetch(`${ctx.baseUrl}/api/admin/mca-datasets/import`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${ctx.adminToken}`},
      body: buildDatasetFormData({
        content: '%PDF-1.4\nfake',
        fileName: 'evil.pdf',
        mimeType: 'application/pdf',
      }),
    });
    assert.equal(badExt.status, 400);

    // 3. Disguised PDF binary renamed to .csv
    const disguisedPdf = await fetch(`${ctx.baseUrl}/api/admin/mca-datasets/import`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${ctx.adminToken}`},
      body: buildDatasetFormData({
        content: '%PDF-1.4\n1 0 obj',
        fileName: 'disguised.csv',
        mimeType: 'text/csv',
      }),
    });
    assert.equal(disguisedPdf.status, 400);

    // 4. Disguised PE/EXE binary renamed to .json
    const disguisedExe = await fetch(`${ctx.baseUrl}/api/admin/mca-datasets/import`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${ctx.adminToken}`},
      body: buildDatasetFormData({
        content: new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03]),
        fileName: 'payload.json',
        mimeType: 'application/json',
      }),
    });
    assert.equal(disguisedExe.status, 400);

    // 5. Missing required column (no CompanyStatus column)
    const missingCol = await fetch(`${ctx.baseUrl}/api/admin/mca-datasets/import`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${ctx.adminToken}`},
      body: buildDatasetFormData({
        content: 'CIN,CompanyName,State\nU85300DL2021NPL381234,Seva Foundation,DL',
        fileName: 'missing_status.csv',
        mimeType: 'text/csv',
      }),
    });
    assert.equal(missingCol.status, 400);
    assert.equal(ctx.store.records.length, 0);
  } finally {
    await ctx.cleanup();
  }
});

test('MCA dataset import validates rows, prevents duplicate CIN & older-dataset overwrites, handles mid-batch failure recovery & isolated rollback, and wires non-live orchestrator fallback', async (t) => {
  const ctx = await setupMcaHarness(t);
  const originalFetch = globalThis.fetch;

  try {
    // 1. Import CSV with 1 invalid CIN, 1 duplicate CIN, and 2 valid unique CINs
    const csvBatch1 = [
      'CIN,CompanyName,CompanyStatus,CompanyCategory,CompanySubCategory,CompanyRegistrationdate_date,CompanyStateCode,Registered_Office_Address',
      'u85300dl2021npl381234,SEVA BHARATI FOUNDATION,Active,Company limited by Guarantee,Non-govt company,2021-05-14,DL,"12 Connaught Place, New Delhi"',
      'BAD-CIN-123,Invalid Company,Active,Private,Non-govt,2020-01-01,DL,Delhi',
      'U85300DL2021NPL381234,SEVA BHARATI FOUNDATION DUP,Active,Company limited by Guarantee,Non-govt company,2021-05-14,DL,Delhi',
      'U85100MH2019NPL321001,SAHYADRI SEVA FOUNDATION,Active,Company limited by Guarantee,Non-govt company,2019-03-20,MH,"24 FC Road, Pune"',
    ].join('\n');

    const res1 = await originalFetch(`${ctx.baseUrl}/api/admin/mca-datasets/import`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${ctx.adminToken}`},
      body: buildDatasetFormData({
        content: csvBatch1,
        fileName: 'mca_nov15.csv',
        mimeType: 'text/csv',
        datasetDate: '2026-11-15',
        downloadedAt: '2026-11-16',
        coverage: 'All India',
      }),
    });
    assert.equal(res1.status, 201);
    const json1 = (await res1.json()) as {
      importRecord: {
        _id: string;
        status: string;
        recordCount: number;
        insertedCount: number;
        rejectedCount: number;
        duplicateCount: number;
      };
    };
    assert.equal(json1.importRecord.status, 'active');
    assert.equal(json1.importRecord.recordCount, 4);
    assert.equal(json1.importRecord.insertedCount, 2);
    assert.equal(json1.importRecord.rejectedCount, 1);
    assert.equal(json1.importRecord.duplicateCount, 1);
    assert.ok(
      ctx.store.auditLogs.some((a) => a.action === 'MCA_DATASET_IMPORT_ACTIVATED')
    );

    // 2. Import newer JSON dataset (2026-11-25) updating CIN 1 and adding CIN 3
    const jsonBatch2 = JSON.stringify({
      records: [
        {
          CIN: 'U85300DL2021NPL381234',
          CompanyName: 'SEVA BHARATI FOUNDATION',
          CompanyStatus: 'Active',
          CompanyCategory: 'Company limited by Guarantee',
          CompanySubCategory: 'Non-govt company',
          CompanyRegistrationdate_date: '2021-05-14',
          CompanyStateCode: 'DL',
          Registered_Office_Address: '12 Connaught Place, New Delhi',
        },
        {
          CIN: 'U85300AP2022NPL410009',
          CompanyName: 'COASTAL HOPE SECTION 8 FOUNDATION',
          CompanyStatus: 'Active',
          CompanyCategory: 'Company limited by Guarantee',
          CompanySubCategory: 'Non-govt company',
          CompanyRegistrationdate_date: '2022-07-10',
          CompanyStateCode: 'AP',
          Registered_Office_Address: '14 Beach Road, Visakhapatnam',
        },
      ],
    });

    const res2 = await originalFetch(`${ctx.baseUrl}/api/admin/mca-datasets/import`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${ctx.adminToken}`},
      body: buildDatasetFormData({
        content: jsonBatch2,
        fileName: 'mca_nov25.json',
        mimeType: 'application/json',
        datasetDate: '2026-11-25',
        downloadedAt: '2026-11-26',
        coverage: 'All India',
      }),
    });
    assert.equal(res2.status, 201);
    const json2 = (await res2.json()) as {
      importRecord: {_id: string; updatedCount: number; insertedCount: number};
    };
    assert.equal(json2.importRecord.updatedCount, 1);
    assert.equal(json2.importRecord.insertedCount, 1);

    // 3. Reject older dataset (2026-10-01) from overwriting active 2026-11-25 snapshot
    const olderRes = await originalFetch(`${ctx.baseUrl}/api/admin/mca-datasets/import`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${ctx.adminToken}`},
      body: buildDatasetFormData({
        content: csvBatch1,
        fileName: 'mca_old_oct.csv',
        mimeType: 'text/csv',
        datasetDate: '2026-10-01',
        downloadedAt: '2026-10-02',
        coverage: 'All India',
      }),
    });
    assert.equal(olderRes.status, 409);

    // 4. Test orchestrator fallback when remote api.data.gov.in is unreachable
    env.dataGovIn.apiKey = 'TEST_MCA_KEY';
    env.dataGovIn.mcaResourceId = 'res-mca-001';
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith(ctx.baseUrl)) return originalFetch(url, init);
      throw new Error('connect EHOSTUNREACH 164.100.61.198:443');
    };

    const matchedSnapshot = await runMultiSourceNgoVerification({
      organizationName: 'Seva Bharati Foundation',
      registrationNumber: 'U85300DL2021NPL381234',
      organizationType: 'Section 8 Company',
      city: 'New Delhi',
      state: 'Delhi',
      incorporationDate: '2021-05-14',
      address: '12 Connaught Place, New Delhi',
    });
    assert.equal(matchedSnapshot.primaryResult.status, 'VERIFIED_MATCH');
    assert.equal(
      matchedSnapshot.primaryResult.verificationOrigin,
      'imported_dataset_snapshot'
    );
    assert.equal(matchedSnapshot.primaryResult.isLiveVerification, false);
    assert.equal(matchedSnapshot.primaryResult.sourceDataLastUpdatedAt, '2026-11-25');
    assert.equal(
      matchedSnapshot.primaryResult.officialQuery.datasetCoverage,
      'All India'
    );
    assert.equal(
      typeof matchedSnapshot.primaryResult.officialQuery.snapshotAgeDays,
      'number'
    );
    assert.match(matchedSnapshot.primaryResult.summaryMessage, /NOT a live MCA query/i);

    // Refinement 4: approval policy reflects non-live snapshot notice and never auto-approves
    const snapshotPolicy = evaluateNgoApprovalPolicy({
      profile: {organizationType: 'Section 8 Company', additionalRegistrations: {}},
      logsNewestFirst: [
        {
          verificationSource: matchedSnapshot.primaryResult.verificationSource,
          verificationResult: matchedSnapshot.primaryResult.legacyVerificationResult,
          standardStatus: matchedSnapshot.primaryResult.status,
          verificationOrigin: matchedSnapshot.primaryResult.verificationOrigin,
          sourceLastUpdatedAt: matchedSnapshot.primaryResult.sourceDataLastUpdatedAt,
          officialQuery: matchedSnapshot.primaryResult.officialQuery,
        },
      ],
    });
    assert.match(snapshotPolicy.reason, /Non-live imported MCA snapshot/i);
    assert.match(snapshotPolicy.reason, /never auto-approved/i);

    // Refinement 3: Absent CIN in imported snapshot MUST NOT produce MISMATCH
    const absentSnap = await runMultiSourceNgoVerification({
      organizationName: 'Brand New 2026 Section 8 NGO',
      registrationNumber: 'U85300KA2026NPL999888',
      organizationType: 'Section 8 Company',
      city: 'Bengaluru',
      state: 'Karnataka',
      incorporationDate: '2026-12-01',
    });
    assert.equal(absentSnap.primaryResult.status, 'MANUAL_VERIFICATION_REQUIRED');
    assert.notEqual(absentSnap.primaryResult.status, 'MISMATCH');
    assert.match(
      absentSnap.primaryResult.summaryMessage,
      /incomplete dataset coverage|NOT treated as a mismatch/i
    );

    // 5. Recoverable rollback of batch 2 preserves unrelated active records & restores prior active CIN 1
    const rollbackRes = await originalFetch(
      `${ctx.baseUrl}/api/admin/mca-datasets/imports/${json2.importRecord._id}/rollback`,
      {
        method: 'POST',
        headers: {Authorization: `Bearer ${ctx.adminToken}`},
      }
    );
    assert.equal(rollbackRes.status, 200);
    const rollbackJson = (await rollbackRes.json()) as {
      deactivatedCount: number;
      restoredCount: number;
    };
    assert.equal(rollbackJson.deactivatedCount, 2); // CIN 1 (batch2) + CIN 3 (batch2)
    assert.equal(rollbackJson.restoredCount, 1); // CIN 1 (batch1 restored)
    assert.ok(ctx.store.auditLogs.some((a) => a.action === 'MCA_DATASET_ROLLED_BACK'));

    // CIN 2 from batch 1 remained active throughout, and CIN 1 from batch 1 is active again
    const activeAfterRollback = ctx.store.records.filter((r) => r.isActive === true);
    assert.equal(activeAfterRollback.length, 2);
    assert.equal(
      activeAfterRollback.every(
        (r) => String(r.importId) === json1.importRecord._id
      ),
      true
    );

    // 6. Failed mid-staging import recovery leaves active records completely intact
    const origInsertMany = McaDatasetRecord.insertMany;
    t.mock.method(McaDatasetRecord, 'insertMany', async () => {
      throw new Error('Simulated mid-batch write error');
    });

    const failedRes = await originalFetch(
      `${ctx.baseUrl}/api/admin/mca-datasets/import`,
      {
        method: 'POST',
        headers: {Authorization: `Bearer ${ctx.adminToken}`},
        body: buildDatasetFormData({
          content: csvBatch1,
          fileName: 'mca_fail_recovery.csv',
          mimeType: 'text/csv',
          datasetDate: '2026-12-01',
          downloadedAt: '2026-12-01',
          coverage: 'All India',
        }),
      }
    );
    assert.equal(failedRes.status, 500);
    assert.equal(
      ctx.store.records.filter((r) => r.isActive === true).length,
      2
    );
    assert.ok(ctx.store.auditLogs.some((a) => a.action === 'MCA_DATASET_IMPORT_FAILED'));
    McaDatasetRecord.insertMany = origInsertMany;
  } finally {
    globalThis.fetch = originalFetch;
    await ctx.cleanup();
  }
});
