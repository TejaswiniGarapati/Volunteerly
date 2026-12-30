import assert from 'node:assert/strict';
import test from 'node:test';
import {env} from '../backend/config/env.ts';
import {NgoProfile} from '../backend/models/NgoProfile.ts';
import {VerificationLog} from '../backend/models/VerificationLog.ts';
import {mcaRegistryService} from '../backend/services/mcaRegistryService.ts';
import {fcraRegistryService} from '../backend/services/verification/fcraRegistryService.ts';
import {ngoDarpanService} from '../backend/services/verification/ngoDarpanService.ts';
import {stateSocietyRegistryService} from '../backend/services/verification/stateSocietyRegistryService.ts';
import {trustRegistryService} from '../backend/services/verification/trustRegistryService.ts';
import {sanitizeErrorDetails} from '../backend/services/verification/types.ts';
import {
  runMultiSourceNgoVerification,
  selectPrimaryAdapterKey,
} from '../backend/services/verification/verificationOrchestrator.ts';

function withPatchedEnv<T>(
  patch: () => () => void,
  fn: () => Promise<T>
): Promise<T> {
  const restore = patch();
  return fn().finally(restore);
}

test('sanitizeErrorDetails redacts API keys and bearer tokens', () => {
  const secret = 'super-secret-gov-key-987654';
  const raw = `GET https://api.data.gov.in/resource/x?api-key=${secret} Authorization: Bearer abcdef123456`;
  const cleaned = sanitizeErrorDetails(raw, [secret]);
  assert.equal(cleaned.includes(secret), false);
  assert.equal(cleaned.includes('abcdef123456'), false);
  assert.match(cleaned, /\[REDACTED\]/);
});

test('mcaRegistryService returns MISMATCH for invalid CIN without calling external API', async () => {
  const res = await mcaRegistryService.verify({
    organizationName: 'Test Foundation',
    registrationNumber: 'INVALID-CIN',
    organizationType: 'Section 8 Company',
  });
  assert.equal(res.adapterKey, 'mcaRegistryService');
  assert.equal(res.status, 'MISMATCH');
  assert.equal(res.legacyVerificationResult, 'discrepancy_found');
  assert.equal(res.isLiveVerification, false);
  assert.equal(res.officialQuery.queryStatus, 'invalid_cin');
});

test('mcaRegistryService handles SOURCE_UNAVAILABLE, MISMATCH, and VERIFIED_MATCH against data.gov.in cleanly', async () => {
  const originalFetch = globalThis.fetch;
  const origKey = env.dataGovIn.apiKey;
  const origRes = env.dataGovIn.mcaResourceId;

  // 1. Missing config -> SOURCE_UNAVAILABLE
  await withPatchedEnv(
    () => {
      env.dataGovIn.apiKey = '';
      env.dataGovIn.mcaResourceId = '';
      return () => {
        env.dataGovIn.apiKey = origKey;
        env.dataGovIn.mcaResourceId = origRes;
      };
    },
    async () => {
      const res = await mcaRegistryService.verify({
        organizationName: 'Seva Bharati Foundation',
        registrationNumber: 'U85300DL2021NPL381234',
        organizationType: 'Section 8 Company',
      });
      assert.equal(res.status, 'SOURCE_UNAVAILABLE');
      assert.equal(res.isLiveVerification, false);
      assert.equal(res.officialQuery.queryStatus, 'not_configured');
    }
  );

  // 2. Network error -> SOURCE_UNAVAILABLE with secret redacted
  await withPatchedEnv(
    () => {
      env.dataGovIn.apiKey = 'TEST_SECRET_KEY_XYZ';
      env.dataGovIn.mcaResourceId = 'res-1234';
      globalThis.fetch = async () => {
        throw new Error('connect EHOSTUNREACH 164.100.61.198:443 TEST_SECRET_KEY_XYZ');
      };
      return () => {
        env.dataGovIn.apiKey = origKey;
        env.dataGovIn.mcaResourceId = origRes;
        globalThis.fetch = originalFetch;
      };
    },
    async () => {
      const res = await mcaRegistryService.verify({
        organizationName: 'Seva Bharati Foundation',
        registrationNumber: 'U85300DL2021NPL381234',
        organizationType: 'Section 8 Company',
      });
      assert.equal(res.status, 'SOURCE_UNAVAILABLE');
      assert.equal(res.errorDetailsSafe.includes('TEST_SECRET_KEY_XYZ'), false);
    }
  );

  // 3. HTTP 200 matched active record -> VERIFIED_MATCH (periodically updated dataset, not live)
  await withPatchedEnv(
    () => {
      env.dataGovIn.apiKey = 'TEST_SECRET_KEY_XYZ';
      env.dataGovIn.mcaResourceId = 'res-matched';
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (!u.includes('filters%5B')) {
          return new Response(
            JSON.stringify({
              title: 'MCA Company Master Data',
              updated_date: '2026-10-01',
              field: [{id: 'CIN', name: 'CIN'}],
              records: [{CIN: 'U85300DL2021NPL381234'}],
            }),
            {status: 200}
          );
        }
        return new Response(
          JSON.stringify({
            title: 'MCA Company Master Data',
            updated_date: '2026-10-01',
            records: [
              {
                CIN: 'U85300DL2021NPL381234',
                CompanyName: 'SEVA BHARATI FOUNDATION',
                CompanyStatus: 'Active',
                CompanyCategory: 'Company limited by Guarantee',
                CompanySubCategory: 'Non-govt company',
                CompanyClass: 'Private',
                CompanyRegistrationdate_date: '2021-05-14',
                CompanyROCcode: 'RoC-Delhi',
                CompanyStateCode: 'DL',
                Registered_Office_Address: '12 Connaught Place, New Delhi',
              },
            ],
          }),
          {status: 200}
        );
      };
      return () => {
        env.dataGovIn.apiKey = origKey;
        env.dataGovIn.mcaResourceId = origRes;
        globalThis.fetch = originalFetch;
      };
    },
    async () => {
      const res = await mcaRegistryService.verify({
        organizationName: 'Seva Bharati Foundation',
        registrationNumber: 'U85300DL2021NPL381234',
        organizationType: 'Section 8 Company',
        state: 'Delhi',
        incorporationDate: '2021-05-14',
        address: '12 Connaught Place, New Delhi',
      });
      assert.equal(res.status, 'VERIFIED_MATCH');
      assert.equal(res.verificationOrigin, 'periodically_updated_dataset');
      assert.equal(res.isLiveVerification, false);
      assert.equal(res.fieldsCompared.length, 7);
      assert.equal(res.sourceDataLastUpdatedAt, '2026-10-01');
      assert.equal(res.matchSummary.mismatchedFields.length, 0);
    }
  );
});

test('mcaRegistryService supports imported official MCA snapshot without treating it as live verification', async () => {
  const res = await mcaRegistryService.verify({
    organizationName: 'Seva Bharati Foundation',
    registrationNumber: 'U85300DL2021NPL381234',
    organizationType: 'Section 8 Company',
    state: 'Delhi',
    incorporationDate: '2021-05-14',
    address: '12 Connaught Place, New Delhi',
    preferImportedMcaSnapshot: true,
    importedMcaLookup: async (cin) => ({
      datasetSource: 'MCA21 Official Master CSV',
      datasetDate: '2026-11-15',
      dataCoverage: 'All India Section 8 Companies',
      record: {
        CIN: cin,
        CompanyName: 'SEVA BHARATI FOUNDATION',
        CompanyStatus: 'Active',
        CompanyCategory: 'Company limited by Guarantee',
        CompanySubCategory: 'Non-govt company',
        CompanyRegistrationdate_date: '2021-05-14',
        CompanyStateCode: 'DL',
        Registered_Office_Address: '12 Connaught Place, New Delhi',
      },
    }),
  });

  assert.equal(res.status, 'VERIFIED_MATCH');
  assert.equal(res.verificationOrigin, 'imported_dataset_snapshot');
  assert.equal(res.isLiveVerification, false);
  assert.equal(res.sourceDataLastUpdatedAt, '2026-11-15');
  assert.match(res.sourceName, /NOT live verification/i);
});

test('stateSocietyRegistryService resolves state authority and returns MANUAL_VERIFICATION_REQUIRED without scraping', async () => {
  const apRes = await stateSocietyRegistryService.verify({
    organizationName: 'Coastal Hope Society',
    registrationNumber: 'SOC/AP/2021/4421',
    organizationType: 'Registered Society',
    state: 'Andhra Pradesh',
    district: 'Guntur',
    registrationYear: '2021',
  });
  assert.equal(apRes.adapterKey, 'stateSocietyRegistryService');
  assert.equal(apRes.status, 'MANUAL_VERIFICATION_REQUIRED');
  assert.equal(apRes.isLiveVerification, false);
  assert.equal(apRes.officialSourceUrl, 'https://registration.ap.gov.in');
  assert.match(apRes.sourceName, /AP IGRS/);

  const badReg = await stateSocietyRegistryService.verify({
    organizationName: 'Invalid Society',
    registrationNumber: '12',
    organizationType: 'Registered Society',
    state: 'Delhi',
  });
  assert.equal(badReg.status, 'MISMATCH');
});

test('trustRegistryService distinguishes jurisdiction and returns MANUAL_VERIFICATION_REQUIRED', async () => {
  const mhTrust = await trustRegistryService.verify({
    organizationName: 'Sahyadri Public Charitable Trust',
    registrationNumber: 'E-14521/Pune',
    organizationType: 'Registered Trust',
    state: 'Maharashtra',
    incorporationDate: '2019-03-20',
  });
  assert.equal(mhTrust.adapterKey, 'trustRegistryService');
  assert.equal(mhTrust.status, 'MANUAL_VERIFICATION_REQUIRED');
  assert.equal(mhTrust.verificationSource, 'Charity Commissioner');
  assert.equal(mhTrust.officialSourceUrl, 'https://charity.maharashtra.gov.in');

  const generalTrust = await trustRegistryService.verify({
    organizationName: 'Vikas Welfare Trust',
    registrationNumber: 'DOC-89/2022',
    organizationType: 'Registered Trust',
    state: 'Karnataka',
    registeringAuthority: 'Sub-Registrar Bengaluru North',
  });
  assert.equal(generalTrust.status, 'MANUAL_VERIFICATION_REQUIRED');
  assert.equal(generalTrust.verificationSource, 'Trust Registry / Sub-Registrar');
});

test('ngoDarpanService validates format, disables live HTTP calls, and requires manual official-source verification', async () => {
  const invalid = await ngoDarpanService.verify({
    organizationName: 'Darpan Org',
    registrationNumber: 'BAD-DARPAN',
    organizationType: 'NGO with NGO Darpan ID',
  });
  assert.equal(invalid.status, 'MISMATCH');
  assert.equal(invalid.isLiveVerification, false);

  const origFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error('Live HTTP call must not be made for NGO Darpan');
  };

  try {
    const manual = await ngoDarpanService.verify({
      organizationName: 'Darpan Org',
      registrationNumber: 'AP/2020/0251111',
      organizationType: 'NGO with NGO Darpan ID',
      state: 'Andhra Pradesh',
    });
    assert.equal(manual.status, 'MANUAL_VERIFICATION_REQUIRED');
    assert.equal(manual.isLiveVerification, false);
    assert.equal(manual.officialSourceUrl, 'https://ngodarpan.gov.in');
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('fcraRegistryService treats FCRA as optional for non-FCRA NGOs and enforces format when provided', async () => {
  const optionalSkipped = await fcraRegistryService.verify({
    organizationName: 'Local Youth Society',
    registrationNumber: 'SOC/DL/2020/9981',
    organizationType: 'Registered Society',
  });
  assert.equal(optionalSkipped.status, 'MANUAL_VERIFICATION_REQUIRED');
  assert.match(optionalSkipped.summaryMessage, /optional/i);

  const primaryMissing = await fcraRegistryService.verify({
    organizationName: 'Global Relief Association',
    registrationNumber: '   ',
    organizationType: 'FCRA Registered Association',
  });
  assert.equal(primaryMissing.status, 'MISMATCH');

  const validUnauth = await fcraRegistryService.verify({
    organizationName: 'Global Relief Association',
    registrationNumber: '231661489',
    organizationType: 'FCRA Registered Association',
  });
  assert.equal(validUnauth.status, 'MANUAL_VERIFICATION_REQUIRED');
  assert.equal(validUnauth.officialSourceUrl, 'https://fcraonline.nic.in');
});

test('verificationOrchestrator routes primary types and optional secondary registrations cleanly', async () => {
  assert.equal(selectPrimaryAdapterKey('Section 8 Company'), 'mcaRegistryService');
  assert.equal(selectPrimaryAdapterKey('Registered Society'), 'stateSocietyRegistryService');
  assert.equal(selectPrimaryAdapterKey('Society'), 'stateSocietyRegistryService');
  assert.equal(selectPrimaryAdapterKey('Registered Trust'), 'trustRegistryService');
  assert.equal(selectPrimaryAdapterKey('Trust'), 'trustRegistryService');
  assert.equal(selectPrimaryAdapterKey('NGO with NGO Darpan ID'), 'ngoDarpanService');
  assert.equal(
    selectPrimaryAdapterKey('FCRA Registered Association'),
    'fcraRegistryService'
  );

  const multi = await runMultiSourceNgoVerification({
    organizationName: 'Andhra Grama Seva Samithi',
    registrationNumber: 'SOC/AP/2018/1022',
    organizationType: 'Registered Society',
    state: 'Andhra Pradesh',
    additionalRegistrations: {
      darpanId: 'AP/2019/0240011',
    },
  });

  assert.equal(multi.primaryResult.adapterKey, 'stateSocietyRegistryService');
  assert.equal(multi.secondaryResults.length, 1);
  assert.equal(multi.secondaryResults[0].adapterKey, 'ngoDarpanService');
});

test('NgoProfile & VerificationLog preserve legacy enums and validate new fields backward-compatibly', async () => {
  const baseDoc = {
    docType: 'registration_certificate',
    cloudinaryPublicId: 'volunteerly/private-docs/ngos/test',
    resourceType: 'raw',
    format: 'pdf',
    bytes: 2048,
    accessMode: 'authenticated',
    originalName: 'cert.pdf',
    mimeType: 'application/pdf',
  };

  // Legacy NGO document validates
  const legacyProfile = new NgoProfile({
    userId: '507f1f77bcf86cd799439011',
    organizationName: 'Legacy Trust',
    registrationNumber: 'TR-1998-01',
    organizationType: 'Trust',
    city: 'Vijayawada',
    address: '10 MG Road',
    contactPersonName: 'A. Rao',
    contactPhone: '9876543210',
    missionStatement: 'Community literacy and health drives across villages.',
    documents: [baseDoc],
  });
  await legacyProfile.validate();
  assert.equal(legacyProfile.registrationNumberNormalized, 'TR-1998-01');

  // New primary type with optional secondary Darpan + FCRA validates
  const modernProfile = new NgoProfile({
    userId: '507f1f77bcf86cd799439012',
    organizationName: 'Modern FCRA Society',
    registrationNumber: 'SOC/AP/2020/551',
    organizationType: 'Registered Society',
    city: 'Guntur',
    state: 'Andhra Pradesh',
    district: 'Guntur',
    registrationYear: '2020',
    additionalRegistrations: {
      darpanId: 'AP/2021/0299111',
      fcraRegistrationNumber: '010180222',
    },
    address: 'Brodipet, Guntur',
    contactPersonName: 'K. Devi',
    contactPhone: '9876501234',
    missionStatement: 'Rural education support and youth civic engagement programs.',
    documents: [{...baseDoc, docType: 'fcra_certificate'}],
  });
  await modernProfile.validate();
  assert.equal(modernProfile.registrationNumberNormalized, 'SOC/AP/2020/551');

  const stdLog = new VerificationLog({
    ngoUserId: '507f1f77bcf86cd799439012',
    ngoProfileId: modernProfile._id,
    registrationNumber: 'SOC/AP/2020/551',
    searchedIdentifier: 'SOC/AP/2020/551',
    verificationSource: 'State Registrar of Societies',
    verificationMode: 'source_access_required',
    sourceType: 'live_api_unavailable',
    verificationOrigin: 'none',
    isLiveVerification: false,
    officialSourceUrl: 'https://registration.ap.gov.in',
    standardStatus: 'MANUAL_VERIFICATION_REQUIRED',
    automatedChecks: {
      regFormatValid: true,
      duplicateRegFound: false,
      docsUploadedValid: true,
      notes: 'Precheck ok',
    },
    verificationResult: 'access_required',
  });
  await stdLog.validate();
});

test('verificationOrchestrator falls back Section 8 MCA verification to MANUAL_VERIFICATION_REQUIRED when official source and imported dataset are unavailable', async () => {
  const originalFetch = globalThis.fetch;
  const origKey = env.dataGovIn.apiKey;
  const origRes = env.dataGovIn.mcaResourceId;

  await withPatchedEnv(
    () => {
      env.dataGovIn.apiKey = 'TEST_KEY_123';
      env.dataGovIn.mcaResourceId = 'res-mca-unavail';
      globalThis.fetch = async () => {
        throw new Error('connect EHOSTUNREACH 164.100.61.198:443');
      };
      return () => {
        env.dataGovIn.apiKey = origKey;
        env.dataGovIn.mcaResourceId = origRes;
        globalThis.fetch = originalFetch;
      };
    },
    async () => {
      const multi = await runMultiSourceNgoVerification({
        organizationName: 'Seva Bharati Foundation',
        registrationNumber: 'U85300DL2021NPL381234',
        organizationType: 'Section 8 Company',
        state: 'Delhi',
        incorporationDate: '2021-05-14',
        importedMcaLookup: async () => null,
        importedMcaSnapshotMeta: async () => null,
      });

      assert.equal(multi.primaryResult.adapterKey, 'mcaRegistryService');
      assert.equal(multi.primaryResult.status, 'MANUAL_VERIFICATION_REQUIRED');
      assert.equal(multi.primaryResult.legacyVerificationResult, 'access_required');
      assert.equal(multi.primaryResult.isLiveVerification, false);
      assert.match(multi.primaryResult.errorDetailsSafe, /EHOSTUNREACH/i);
      assert.match(
        multi.primaryResult.summaryMessage,
        /Official source access is currently unavailable\. Please proceed with manual document verification\./
      );
    }
  );
});
