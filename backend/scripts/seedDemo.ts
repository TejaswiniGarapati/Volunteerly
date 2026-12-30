import crypto from 'crypto';
import path from 'path';
import {fileURLToPath} from 'url';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import {Attendance} from '../models/Attendance.ts';
import {AuditLog} from '../models/AuditLog.ts';
import {Certificate} from '../models/Certificate.ts';
import {CreditTransaction} from '../models/CreditTransaction.ts';
import {Event, type CreditAwardMode, type EventStatus} from '../models/Event.ts';
import {McaDatasetImport} from '../models/McaDatasetImport.ts';
import {McaDatasetRecord} from '../models/McaDatasetRecord.ts';
import {NgoProfile, type NgoOrganizationType} from '../models/NgoProfile.ts';
import {Notification} from '../models/Notification.ts';
import {Registration} from '../models/Registration.ts';
import {StudentProfile} from '../models/StudentProfile.ts';
import {Task} from '../models/Task.ts';
import {User} from '../models/User.ts';
import {VerificationLog} from '../models/VerificationLog.ts';
import {sanitizeLogText} from '../middleware/errorHandler.ts';
import {computeCertificateVerificationHash, getCertificateSigningSecret} from '../services/certificateService.ts';
import {calculateVolunteerCredits, roundCredits} from '../utils/creditCalculator.ts';
import {generateTemporaryPassword, validatePasswordStrength} from '../utils/credentials.ts';
import {
  DEMO_EMAIL_DOMAIN,
  DEMO_SOURCE_MARKER,
  validateDemoEnvConfig,
} from './demoSafety.ts';

dotenv.config();

export const DEMO_EVENT_CATEGORIES = [
  'Education & Literacy',
  'Environment & Conservation',
  'Public Health & Sanitation',
  'Food Security & Nutrition',
  'Disaster Relief & Preparedness',
  'Digital Literacy & Inclusion',
  'Elder Care & Support',
  'Animal Welfare',
  'Women Empowerment',
  'Youth Mentorship & Sports',
  'Civic Engagement & Governance',
  'Arts, Culture & Heritage',
  'Rural Development',
  'Disability Inclusion & Accessibility',
  'Blood Donation & Medical Camps',
] as const;

export interface DemoSeedSummary {
  databaseName: string;
  alreadySeeded: boolean;
  demoMarker: string;
  categoriesCovered: number;
  counts: {
    users: number;
    students: number;
    ngos: number;
    events: number;
    registrations: number;
    tasks: number;
    attendance: number;
    creditTransactions: number;
    certificates: number;
    verificationLogs: number;
    notifications: number;
    auditLogs: number;
  };
  sampleAccounts: {
    adminEmail: string;
    studentEmail: string;
    ngoEmail: string;
    issuedCertificateCode: string;
    revokedCertificateCode: string;
  };
}

function resolveDemoPassword(
  explicitPassword: string | undefined,
  envSource: Record<string, string | undefined>
): {password: string; generatedAtRuntime: boolean} {
  const candidate = (explicitPassword ?? envSource.DEMO_SEED_PASSWORD ?? '').trim();
  if (candidate) {
    const strengthErr = validatePasswordStrength(candidate);
    if (strengthErr) {
      throw new Error(`Invalid DEMO_SEED_PASSWORD: ${strengthErr}`);
    }
    return {password: candidate, generatedAtRuntime: false};
  }
  return {password: generateTemporaryPassword(14), generatedAtRuntime: true};
}

function daysFromNow(days: number, hoursOffset = 0): Date {
  return new Date(Date.now() + days * 24 * 3600 * 1000 + hoursOffset * 3600 * 1000);
}

export async function runDemoSeed(options?: {
  envSource?: Record<string, string | undefined>;
  skipConnect?: boolean;
  demoPassword?: string;
  logger?: (msg: string) => void;
}): Promise<DemoSeedSummary> {
  const log = options?.logger ?? ((msg: string) => console.log(msg));
  const envSource = options?.envSource ?? process.env;
  const config = validateDemoEnvConfig(envSource);

  // Ensure HMAC certificate signing secret is available before inserting certificates
  getCertificateSigningSecret();

  const {password: demoPlainPassword, generatedAtRuntime} = resolveDemoPassword(
    options?.demoPassword,
    envSource
  );
  const passwordHash = await bcrypt.hash(demoPlainPassword, 10);

  const shouldConnect = !options?.skipConnect;
  if (shouldConnect && mongoose.connection.readyState !== 1) {
    await mongoose.connect(config.demoMongoUri, {
      dbName: config.databaseName,
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    });
  }

  try {
    const adminEmail = `admin@${DEMO_EMAIL_DOMAIN}`;
    const existingAdmin = await User.findOne({email: adminEmail}).lean();
    if (existingAdmin) {
      log(
        `[VOLUNTEERLY Demo Seed] Synthetic demo dataset already present in '${config.databaseName}'. Run "npm run demo:reset" first to re-seed cleanly.`
      );
      return {
        databaseName: config.databaseName,
        alreadySeeded: true,
        demoMarker: DEMO_SOURCE_MARKER,
        categoriesCovered: DEMO_EVENT_CATEGORIES.length,
        counts: {
          users: 0,
          students: 0,
          ngos: 0,
          events: 0,
          registrations: 0,
          tasks: 0,
          attendance: 0,
          creditTransactions: 0,
          certificates: 0,
          verificationLogs: 0,
          notifications: 0,
          auditLogs: 0,
        },
        sampleAccounts: {
          adminEmail,
          studentEmail: `aarav.mehta@${DEMO_EMAIL_DOMAIN}`,
          ngoEmail: `harborcare.ngo@${DEMO_EMAIL_DOMAIN}`,
          issuedCertificateCode: 'VOL-CERT-2026-900001',
          revokedCertificateCode: 'VOL-CERT-2026-900005',
        },
      };
    }

    const now = new Date();

    // 1. Admin user
    const adminUser = await User.create({
      email: adminEmail,
      role: 'admin',
      status: 'approved',
      passwordHash,
      mustChangePassword: false,
      isBootstrapAdmin: true,
      approvedAt: daysFromNow(-60),
    });

    // 2. Synthetic Student Users & Profiles
    const studentDefs = [
      {
        email: `aarav.mehta@${DEMO_EMAIL_DOMAIN}`,
        status: 'approved' as const,
        uniquePlatformId: 'VOL-STU-2026-9001',
        fullName: 'Aarav Mehta (Demo)',
        phone: '+91-9000009001',
        institution: 'National Demo Institute of Technology',
        department: 'Computer Science',
        yearOfStudy: '3rd Year',
        studentRollNumber: 'DEMO-CS-9001',
        skills: ['First Aid', 'Community Outreach', 'Data Literacy'],
        bio: 'Synthetic demo volunteer focusing on rural digital inclusion and disaster preparedness.',
      },
      {
        email: `diya.nair@${DEMO_EMAIL_DOMAIN}`,
        status: 'approved' as const,
        uniquePlatformId: 'VOL-STU-2026-9002',
        fullName: 'Diya Nair (Demo)',
        phone: '+91-9000009002',
        institution: 'Civic Science Demo University',
        department: 'Public Health',
        yearOfStudy: '2nd Year',
        studentRollNumber: 'DEMO-PH-9002',
        skills: ['Triage Support', 'Nutrition Planning', 'Teaching'],
        bio: 'Synthetic demo student coordinator supporting nutrition and blood donation camps.',
      },
      {
        email: `rohan.kulkarni@${DEMO_EMAIL_DOMAIN}`,
        status: 'approved' as const,
        uniquePlatformId: 'VOL-STU-2026-9003',
        fullName: 'Rohan Kulkarni (Demo)',
        phone: '+91-9000009003',
        institution: 'National Demo Institute of Technology',
        department: 'Environmental Engineering',
        yearOfStudy: '4th Year',
        studentRollNumber: 'DEMO-EE-9003',
        skills: ['Water Testing', 'Field Logistics', 'Mentorship'],
        bio: 'Synthetic demo student volunteer for ecological conservation and youth sports.',
      },
      {
        email: `meera.iyer@${DEMO_EMAIL_DOMAIN}`,
        status: 'approved' as const,
        uniquePlatformId: 'VOL-STU-2026-9004',
        fullName: 'Meera Iyer (Demo)',
        phone: '+91-9000009004',
        institution: 'Metro Arts & Humanities Demo College',
        department: 'Social Work',
        yearOfStudy: '3rd Year',
        studentRollNumber: 'DEMO-SW-9004',
        skills: ['Sign Language Basics', 'Documentation', 'Elder Care'],
        bio: 'Synthetic demo volunteer working on inclusive education and elder care programs.',
      },
      {
        email: `pending.student@${DEMO_EMAIL_DOMAIN}`,
        status: 'pending' as const,
        uniquePlatformId: null,
        fullName: 'Kabir Verma (Demo Pending)',
        phone: '+91-9000009005',
        institution: 'Metro Arts & Humanities Demo College',
        department: 'Economics',
        yearOfStudy: '1st Year',
        studentRollNumber: 'DEMO-EC-9005',
        skills: ['Survey Collection'],
        bio: 'Synthetic pending student verification applicant.',
      },
      {
        email: `docsneeded.student@${DEMO_EMAIL_DOMAIN}`,
        status: 'more_docs_needed' as const,
        uniquePlatformId: null,
        additionalDocsRequestedNote:
          'Demo review note: Please upload a clearer semester bonafide proof.',
        fullName: 'Ananya Rao (Demo Docs Needed)',
        phone: '+91-9000009006',
        institution: 'Civic Science Demo University',
        department: 'Biotechnology',
        yearOfStudy: '2nd Year',
        studentRollNumber: 'DEMO-BT-9006',
        skills: ['Lab Logistics'],
        bio: 'Synthetic student verification record awaiting additional proof.',
      },
    ];

    const createdStudents: Array<{user: InstanceType<typeof User>; profile: InstanceType<typeof StudentProfile>}> = [];
    for (let i = 0; i < studentDefs.length; i++) {
      const def = studentDefs[i];
      const user = await User.create({
        email: def.email,
        role: 'student',
        status: def.status,
        uniquePlatformId: def.uniquePlatformId,
        passwordHash: def.status === 'approved' ? passwordHash : null,
        mustChangePassword: def.status !== 'approved',
        additionalDocsRequestedNote: def.additionalDocsRequestedNote ?? null,
        approvedAt: def.status === 'approved' ? daysFromNow(-45 + i) : null,
        approvedByAdminId: def.status === 'approved' ? adminUser._id : null,
      });

      const profile = await StudentProfile.create({
        userId: user._id,
        fullName: def.fullName,
        phone: def.phone,
        institution: def.institution,
        institutionNormalized: def.institution.toLowerCase(),
        department: def.department,
        yearOfStudy: def.yearOfStudy,
        studentRollNumber: def.studentRollNumber,
        rollNumberNormalized: def.studentRollNumber.toUpperCase(),
        skills: def.skills,
        bio: def.bio,
        documents: [
          {
            docType: 'college_id_card',
            cloudinaryPublicId: `demo/volunteerly_synthetic/student_doc_${i + 1}`,
            resourceType: 'image',
            format: 'png',
            bytes: 2048,
            accessMode: 'authenticated',
            originalName: `demo_student_id_${i + 1}.png`,
            mimeType: 'image/png',
            uploadedAt: daysFromNow(-50 + i),
          },
        ],
        totalCredits: 0,
      });
      createdStudents.push({user, profile});
    }

    // 3. Synthetic NGO Users & Profiles
    const ngoDefs: Array<{
      email: string;
      status: 'approved' | 'pending';
      uniquePlatformId: string | null;
      organizationName: string;
      registrationNumber: string;
      organizationType: NgoOrganizationType;
      city: string;
      state: string;
      district: string;
      registrationYear: string;
      registeringAuthority: string;
      incorporationDate: string;
      darpanId?: string;
      address: string;
      website: string;
      contactPersonName: string;
      contactPhone: string;
      missionStatement: string;
      authorizedSignatoryName: string;
      authorizedSignatoryDesignation: string;
      certificateIssuanceAuthorized: boolean;
    }> = [
      {
        email: `harborcare.ngo@${DEMO_EMAIL_DOMAIN}`,
        status: 'approved',
        uniquePlatformId: 'VOL-NGO-2026-9001',
        organizationName: 'HarborCare Youth Foundation (Demo)',
        registrationNumber: 'U85300MH2020NPL900001',
        organizationType: 'Section 8 Company',
        city: 'Mumbai',
        state: 'Maharashtra',
        district: 'Mumbai Suburban',
        registrationYear: '2020',
        registeringAuthority: 'Ministry of Corporate Affairs (RoC Mumbai)',
        incorporationDate: '2020-04-14',
        darpanId: 'MH/2021/0900001',
        address: 'Plot 12, Demo Civic Center, Bandra East, Mumbai',
        website: 'https://demo.volunteerly.local/harborcare',
        contactPersonName: 'Neha Deshmukh (Demo)',
        contactPhone: '+91-9111109001',
        missionStatement:
          'Synthetic demo Section 8 organization advancing urban literacy, food drives, and civic sanitation.',
        authorizedSignatoryName: 'Dr. Kavita Kulkarni (Demo)',
        authorizedSignatoryDesignation: 'Program Director',
        certificateIssuanceAuthorized: true,
      },
      {
        email: `greenpulse.ngo@${DEMO_EMAIL_DOMAIN}`,
        status: 'approved',
        uniquePlatformId: 'VOL-NGO-2026-9002',
        organizationName: 'GreenPulse Eco Society (Demo)',
        registrationNumber: 'SOC-KA-DEMO-900002',
        organizationType: 'Registered Society',
        city: 'Bengaluru',
        state: 'Karnataka',
        district: 'Bengaluru Urban',
        registrationYear: '2018',
        registeringAuthority: 'Registrar of Societies, Karnataka',
        incorporationDate: '2018-09-02',
        darpanId: 'KA/2019/0900002',
        address: '45 Eco Park Road, Indiranagar, Bengaluru',
        website: 'https://demo.volunteerly.local/greenpulse',
        contactPersonName: 'Vikram Shetty (Demo)',
        contactPhone: '+91-9111109002',
        missionStatement:
          'Synthetic demo registered society restoring lakes, biodiversity corridors, and rural solar infrastructure.',
        authorizedSignatoryName: 'Vikram Shetty (Demo)',
        authorizedSignatoryDesignation: 'General Secretary',
        certificateIssuanceAuthorized: true,
      },
      {
        email: `ashahealth.ngo@${DEMO_EMAIL_DOMAIN}`,
        status: 'approved',
        uniquePlatformId: 'VOL-NGO-2026-9003',
        organizationName: 'Asha Community Health Trust (Demo)',
        registrationNumber: 'TRST-AP-DEMO-900003',
        organizationType: 'Registered Trust',
        city: 'Vijayawada',
        state: 'Andhra Pradesh',
        district: 'NTR',
        registrationYear: '2019',
        registeringAuthority: 'Sub-Registrar of Trusts, Andhra Pradesh',
        incorporationDate: '2019-06-18',
        darpanId: 'AP/2020/0900003',
        address: '18 Seva Bhavan Lane, Benz Circle, Vijayawada',
        website: 'https://demo.volunteerly.local/ashahealth',
        contactPersonName: 'Padma Lakshmi (Demo)',
        contactPhone: '+91-9111109003',
        missionStatement:
          'Synthetic demo charitable trust organizing blood donation camps, elder care, and accessibility outreach.',
        authorizedSignatoryName: 'Padma Lakshmi (Demo)',
        authorizedSignatoryDesignation: 'Managing Trustee',
        certificateIssuanceAuthorized: true,
      },
      {
        email: `pausedcert.ngo@${DEMO_EMAIL_DOMAIN}`,
        status: 'approved',
        uniquePlatformId: 'VOL-NGO-2026-9004',
        organizationName: 'Heritage Arts Collective (Demo Governance Hold)',
        registrationNumber: 'DARPAN-DL-DEMO-900004',
        organizationType: 'NGO with NGO Darpan ID',
        city: 'New Delhi',
        state: 'Delhi',
        district: 'New Delhi',
        registrationYear: '2021',
        registeringAuthority: 'NITI Aayog NGO Darpan Registry',
        incorporationDate: '2021-01-22',
        darpanId: 'DL/2021/0900004',
        address: '7 Mandi House Annex, New Delhi',
        website: 'https://demo.volunteerly.local/heritagearts',
        contactPersonName: 'Samarth Bedi (Demo)',
        contactPhone: '+91-9111109004',
        missionStatement:
          'Synthetic demo NGO illustrating signatory suspension governance while keeping historic records intact.',
        authorizedSignatoryName: 'Samarth Bedi (Demo)',
        authorizedSignatoryDesignation: 'Trustee Coordinator',
        certificateIssuanceAuthorized: false,
      },
      {
        email: `pendingsec8.ngo@${DEMO_EMAIL_DOMAIN}`,
        status: 'pending',
        uniquePlatformId: null,
        organizationName: 'Sankalp Digital Inclusion Foundation (Demo Pending)',
        registrationNumber: 'U80900DL2023NPL900005',
        organizationType: 'Section 8 Company',
        city: 'New Delhi',
        state: 'Delhi',
        district: 'South Delhi',
        registrationYear: '2023',
        registeringAuthority: 'Ministry of Corporate Affairs (RoC Delhi)',
        incorporationDate: '2023-02-11',
        address: '21 Institutional Area, Saket, New Delhi',
        website: 'https://demo.volunteerly.local/sankalp',
        contactPersonName: 'Ritika Sen (Demo)',
        contactPhone: '+91-9111109005',
        missionStatement:
          'Synthetic pending Section 8 NGO awaiting administrator manual MCA verification review.',
        authorizedSignatoryName: 'Ritika Sen (Demo)',
        authorizedSignatoryDesignation: 'Founder Director',
        certificateIssuanceAuthorized: true,
      },
      {
        email: `pendingsociety.ngo@${DEMO_EMAIL_DOMAIN}`,
        status: 'pending',
        uniquePlatformId: null,
        organizationName: 'Paws & Shelter Civic Society (Demo Pending)',
        registrationNumber: 'SOC-TN-DEMO-900006',
        organizationType: 'Registered Society',
        city: 'Chennai',
        state: 'Tamil Nadu',
        district: 'Chennai',
        registrationYear: '2022',
        registeringAuthority: 'Registrar of Societies, Tamil Nadu',
        incorporationDate: '2022-07-19',
        address: '9 Adyar Canal Road, Chennai',
        website: 'https://demo.volunteerly.local/pawsshelter',
        contactPersonName: 'Karthik Subramanian (Demo)',
        contactPhone: '+91-9111109006',
        missionStatement:
          'Synthetic pending registered society awaiting manual official registry verification.',
        authorizedSignatoryName: 'Karthik Subramanian (Demo)',
        authorizedSignatoryDesignation: 'Secretary',
        certificateIssuanceAuthorized: true,
      },
    ];

    const createdNgos: Array<{user: InstanceType<typeof User>; profile: InstanceType<typeof NgoProfile>}> = [];
    for (let i = 0; i < ngoDefs.length; i++) {
      const def = ngoDefs[i];
      const user = await User.create({
        email: def.email,
        role: 'ngo',
        status: def.status,
        uniquePlatformId: def.uniquePlatformId,
        passwordHash: def.status === 'approved' ? passwordHash : null,
        mustChangePassword: def.status !== 'approved',
        approvedAt: def.status === 'approved' ? daysFromNow(-40 + i) : null,
        approvedByAdminId: def.status === 'approved' ? adminUser._id : null,
      });

      const profile = await NgoProfile.create({
        userId: user._id,
        organizationName: def.organizationName,
        registrationNumber: def.registrationNumber,
        registrationNumberNormalized: def.registrationNumber.toUpperCase(),
        organizationType: def.organizationType,
        city: def.city,
        state: def.state,
        district: def.district,
        registrationYear: def.registrationYear,
        registeringAuthority: def.registeringAuthority,
        incorporationDate: def.incorporationDate,
        additionalRegistrations: {
          darpanId: def.darpanId || '',
        },
        address: def.address,
        website: def.website,
        contactPersonName: def.contactPersonName,
        contactPhone: def.contactPhone,
        missionStatement: def.missionStatement,
        authorizedSignatoryName: def.authorizedSignatoryName,
        authorizedSignatoryDesignation: def.authorizedSignatoryDesignation,
        certificateIssuanceAuthorized: def.certificateIssuanceAuthorized,
        signatoryUpdatedAt: daysFromNow(-30),
        signatoryUpdatedByUserId: adminUser._id,
        documents: [
          {
            docType: 'registration_certificate',
            cloudinaryPublicId: `demo/volunteerly_synthetic/ngo_reg_${i + 1}`,
            resourceType: 'raw',
            format: 'pdf',
            bytes: 4096,
            accessMode: 'authenticated',
            originalName: `demo_ngo_registration_${i + 1}.pdf`,
            mimeType: 'application/pdf',
            uploadedAt: daysFromNow(-42 + i),
          },
        ],
      });
      createdNgos.push({user, profile});
    }

    // 4. Synthetic MCA Dataset Snapshot & Verification Logs
    let verificationLogCount = 0;
    const demoSnapshotContent = JSON.stringify([
      {
        CIN: 'U85300MH2020NPL900001',
        CompanyName: 'HarborCare Youth Foundation (Demo)',
        CompanyStatus: 'Active',
      },
      {
        CIN: 'U80900DL2023NPL900005',
        CompanyName: 'Sankalp Digital Inclusion Foundation (Demo)',
        CompanyStatus: 'Active',
      },
    ]);
    const demoImport = await McaDatasetImport.create({
      sourceUrl: 'https://www.mca.gov.in/',
      sourceLabel: '[DEMO] Synthetic MCA Company Master Data Snapshot',
      fileName: 'demo_mca_snapshot.json',
      fileFormat: 'json',
      fileSizeBytes: Buffer.byteLength(demoSnapshotContent),
      fileSha256: crypto.createHash('sha256').update(demoSnapshotContent).digest('hex'),
      datasetDate: daysFromNow(-10),
      datasetDateIso: daysFromNow(-10).toISOString().slice(0, 10),
      downloadedAt: daysFromNow(-9),
      importedAt: daysFromNow(-8),
      coverage: 'All India (Synthetic Demo)',
      coverageNormalized: 'all india (synthetic demo)',
      status: 'active',
      isActiveSnapshot: true,
      recordCount: 2,
      insertedCount: 2,
      uploadedByAdminId: adminUser._id,
    });

    await McaDatasetRecord.create([
      {
        importId: demoImport._id,
        isActive: true,
        importState: 'active',
        datasetDate: demoImport.datasetDate,
        datasetDateIso: demoImport.datasetDateIso,
        sourceUrl: demoImport.sourceUrl,
        coverage: demoImport.coverage,
        cin: 'U85300MH2020NPL900001',
        cinNormalized: 'U85300MH2020NPL900001',
        companyName: 'HarborCare Youth Foundation (Demo)',
        companyNameNormalized: 'harborcare youth foundation demo',
        companyStatus: 'Active',
        companyStatusNormalized: 'active',
        companyCategory: 'Company limited by Guarantee',
        companySubCategory: 'Non-government company',
        companyClass: 'Private (Section 8)',
        incorporationDate: '2020-04-14',
        registeredState: 'Maharashtra',
        registeredStateNormalized: 'maharashtra',
        registeredOfficeAddress: 'Plot 12, Demo Civic Center, Bandra East, Mumbai',
        rocCode: 'RoC-Mumbai',
      },
      {
        importId: demoImport._id,
        isActive: true,
        importState: 'active',
        datasetDate: demoImport.datasetDate,
        datasetDateIso: demoImport.datasetDateIso,
        sourceUrl: demoImport.sourceUrl,
        coverage: demoImport.coverage,
        cin: 'U80900DL2023NPL900005',
        cinNormalized: 'U80900DL2023NPL900005',
        companyName: 'Sankalp Digital Inclusion Foundation (Demo)',
        companyNameNormalized: 'sankalp digital inclusion foundation demo',
        companyStatus: 'Active',
        companyStatusNormalized: 'active',
        companyCategory: 'Company limited by Guarantee',
        companySubCategory: 'Non-government company',
        companyClass: 'Private (Section 8)',
        incorporationDate: '2023-02-11',
        registeredState: 'Delhi',
        registeredStateNormalized: 'delhi',
        registeredOfficeAddress: '21 Institutional Area, Saket, New Delhi',
        rocCode: 'RoC-Delhi',
      },
    ]);

    for (const {user, profile} of createdNgos) {
      const isApproved = user.status === 'approved';
      const isSec8 = profile.organizationType === 'Section 8 Company';
      await VerificationLog.create({
        ngoUserId: user._id,
        ngoProfileId: profile._id,
        registrationNumber: profile.registrationNumber,
        searchedIdentifier: profile.registrationNumber,
        verificationSource: isSec8
          ? 'MCA'
          : profile.organizationType === 'Registered Society'
            ? 'State Registrar of Societies'
            : profile.organizationType === 'Registered Trust'
              ? 'Trust Registry / Sub-Registrar'
              : 'NGO Darpan',
        verificationMode: isApproved ? 'manual_fallback' : 'automated_precheck',
        sourceType: isApproved ? 'manual_fallback' : 'internal_precheck',
        verificationOrigin: 'demo_sample',
        isLiveVerification: false,
        isDemoData: true,
        sourceLabel: isApproved
          ? 'DEMO / SAMPLE DATA — Not Authentic Government Verification'
          : 'DEMO / SAMPLE DATA — Optional Registry Check Not Run',
        officialSourceUrl: isSec8 ? 'https://www.mca.gov.in/' : 'https://ngodarpan.gov.in/',
        referenceDetails: `DEMO / SAMPLE DATA: ref ${profile.registrationNumber}`,
        supportingEvidence: isApproved
          ? 'DEMO / SAMPLE DATA: synthetic certificate of registration & signatory letter placeholder.'
          : 'DEMO / SAMPLE DATA: awaiting manual document review (official source access not configured).',
        automatedChecks: {
          regFormatValid: true,
          duplicateRegFound: false,
          docsUploadedValid: true,
          notes: 'DEMO / SAMPLE DATA: synthetic registration pre-check placeholder.',
          checkedAt: daysFromNow(-38),
        },
        dateChecked: daysFromNow(-37),
        verificationResult: isApproved ? 'verified' : 'pending_review',
        standardStatus: isApproved ? 'VERIFIED_MATCH' : 'MANUAL_VERIFICATION_REQUIRED',
        adminRemarks: isApproved
          ? 'DEMO / SAMPLE DATA: sample record only — never treated as authentic government verification.'
          : 'DEMO / SAMPLE DATA: Official source access is currently unavailable. Please proceed with manual document verification.',
        checkedByAdminId: isApproved ? adminUser._id : null,
      });
      verificationLogCount++;
    }

    // 5. Seed 15 Events covering all 15 DEMO_EVENT_CATEGORIES
    const ngo1 = createdNgos[0].user;
    const ngo2 = createdNgos[1].user;
    const ngo3 = createdNgos[2].user;
    const ngo4 = createdNgos[3].user;

    const eventSpecs: Array<{
      ngoUser: InstanceType<typeof User>;
      category: string;
      title: string;
      description: string;
      location: string;
      isRemote: boolean;
      status: EventStatus;
      startDays: number;
      durationHours: number;
      deadlineDays: number;
      creditAwardMode: CreditAwardMode;
      creditsOffered: number;
      maxCreditsPerEvent: number;
      maxVolunteers: number;
      requiredSkills: string[];
      cancellationReason?: string;
    }> = [
      {
        ngoUser: ngo1,
        category: DEMO_EVENT_CATEGORIES[0],
        title: 'Weekend Foundational Literacy Camp (Demo)',
        description:
          'Synthetic demo reading and numeracy camp supporting middle-school learners with guided exercises.',
        location: 'Mumbai Municipal Center',
        isRemote: false,
        status: 'completed',
        startDays: -24,
        durationHours: 6,
        deadlineDays: -26,
        creditAwardMode: 'per_hour',
        creditsOffered: 5,
        maxCreditsPerEvent: 30,
        maxVolunteers: 20,
        requiredSkills: ['Teaching', 'Communication'],
      },
      {
        ngoUser: ngo2,
        category: DEMO_EVENT_CATEGORIES[1],
        title: 'Urban Lake Shoreline Cleanup & Sampling (Demo)',
        description:
          'Synthetic demo wetland conservation drive including water quality logging and native sapling care.',
        location: 'Bellandur Buffer Park, Bengaluru',
        isRemote: false,
        status: 'completed',
        startDays: -18,
        durationHours: 5,
        deadlineDays: -20,
        creditAwardMode: 'per_event',
        creditsOffered: 20,
        maxCreditsPerEvent: 20,
        maxVolunteers: 25,
        requiredSkills: ['Water Testing', 'Field Logistics'],
      },
      {
        ngoUser: ngo3,
        category: DEMO_EVENT_CATEGORIES[2],
        title: 'Community Hygiene & Water Safety Drive (Demo)',
        description:
          'Synthetic demo public health awareness workshop distributing sanitation kits across neighborhood wards.',
        location: 'Vijayawada Ward 14',
        isRemote: false,
        status: 'completed',
        startDays: -15,
        durationHours: 4,
        deadlineDays: -17,
        creditAwardMode: 'per_hour',
        creditsOffered: 4,
        maxCreditsPerEvent: 24,
        maxVolunteers: 18,
        requiredSkills: ['Community Outreach', 'First Aid'],
      },
      {
        ngoUser: ngo1,
        category: DEMO_EVENT_CATEGORIES[3],
        title: 'Zero-Waste Community Kitchen Distribution (Demo)',
        description:
          'Synthetic demo meal packaging and nutrition verification effort serving neighborhood transit shelters.',
        location: 'Dadar Civic Kitchen, Mumbai',
        isRemote: false,
        status: 'completed',
        startDays: -11,
        durationHours: 4,
        deadlineDays: -13,
        creditAwardMode: 'per_event',
        creditsOffered: 16,
        maxCreditsPerEvent: 16,
        maxVolunteers: 15,
        requiredSkills: ['Nutrition Planning', 'Field Logistics'],
      },
      {
        ngoUser: ngo2,
        category: DEMO_EVENT_CATEGORIES[4],
        title: 'First-Responder Emergency Kit Assembly (Demo)',
        description:
          'Synthetic demo disaster readiness workshop packing flood-relief hygiene and emergency kits.',
        location: 'Bengaluru South Depot',
        isRemote: false,
        status: 'completed',
        startDays: -8,
        durationHours: 5,
        deadlineDays: -10,
        creditAwardMode: 'per_hour',
        creditsOffered: 5,
        maxCreditsPerEvent: 25,
        maxVolunteers: 20,
        requiredSkills: ['First Aid', 'Field Logistics'],
      },
      {
        ngoUser: ngo1,
        category: DEMO_EVENT_CATEGORIES[5],
        title: 'Remote Digital Safety Clinic for Seniors (Demo)',
        description:
          'Synthetic demo remote training mentoring senior residents on safe online banking and fraud awareness.',
        location: 'Online / Remote Workshop',
        isRemote: true,
        status: 'completed',
        startDays: -5,
        durationHours: 3,
        deadlineDays: -7,
        creditAwardMode: 'per_event',
        creditsOffered: 15,
        maxCreditsPerEvent: 15,
        maxVolunteers: 20,
        requiredSkills: ['Data Literacy', 'Communication'],
      },
      {
        ngoUser: ngo3,
        category: DEMO_EVENT_CATEGORIES[6],
        title: 'Assisted Living Companion & Reading Hour (Demo)',
        description:
          'Synthetic demo ongoing engagement pairing verified volunteers with elderly care home residents.',
        location: 'Seva Ashram, Vijayawada',
        isRemote: false,
        status: 'ongoing',
        startDays: -1,
        durationHours: 72,
        deadlineDays: -2,
        creditAwardMode: 'per_hour',
        creditsOffered: 4,
        maxCreditsPerEvent: 20,
        maxVolunteers: 16,
        requiredSkills: ['Elder Care', 'Communication'],
      },
      {
        ngoUser: ngo2,
        category: DEMO_EVENT_CATEGORIES[7],
        title: 'Stray Animal Vaccination Support Desk (Demo)',
        description:
          'Synthetic demo active outreach documenting neighborhood pet vaccination and shelter records.',
        location: 'Indiranagar Shelter, Bengaluru',
        isRemote: false,
        status: 'ongoing',
        startDays: -1,
        durationHours: 48,
        deadlineDays: -2,
        creditAwardMode: 'per_event',
        creditsOffered: 12,
        maxCreditsPerEvent: 12,
        maxVolunteers: 12,
        requiredSkills: ['Documentation'],
      },
      {
        ngoUser: ngo1,
        category: DEMO_EVENT_CATEGORIES[8],
        title: 'Women Micro-Enterprise Accounting Bootcamp (Demo)',
        description:
          'Synthetic demo upcoming financial literacy training helping women self-help groups digitize ledgers.',
        location: 'Andheri Civic Hall, Mumbai',
        isRemote: false,
        status: 'published',
        startDays: 6,
        durationHours: 5,
        deadlineDays: 4,
        creditAwardMode: 'per_hour',
        creditsOffered: 5,
        maxCreditsPerEvent: 25,
        maxVolunteers: 20,
        requiredSkills: ['Data Literacy', 'Teaching'],
      },
      {
        ngoUser: ngo2,
        category: DEMO_EVENT_CATEGORIES[9],
        title: 'Youth Athletics & Academic Mentorship Day (Demo)',
        description:
          'Synthetic demo weekend mentorship pairing college volunteers with high school student athletes.',
        location: 'Koramangala Stadium Annex, Bengaluru',
        isRemote: false,
        status: 'published',
        startDays: 9,
        durationHours: 6,
        deadlineDays: 7,
        creditAwardMode: 'per_event',
        creditsOffered: 18,
        maxCreditsPerEvent: 18,
        maxVolunteers: 30,
        requiredSkills: ['Mentorship'],
      },
      {
        ngoUser: ngo1,
        category: DEMO_EVENT_CATEGORIES[10],
        title: 'Remote Open Civic Data Accessibility Audit (Demo)',
        description:
          'Synthetic demo remote volunteer sprint cataloging municipal accessibility ramps and transit signage.',
        location: 'Online / Civic Data Sprint',
        isRemote: true,
        status: 'published',
        startDays: 12,
        durationHours: 4,
        deadlineDays: 10,
        creditAwardMode: 'per_hour',
        creditsOffered: 5,
        maxCreditsPerEvent: 20,
        maxVolunteers: 25,
        requiredSkills: ['Data Literacy', 'Documentation'],
      },
      {
        ngoUser: ngo4,
        category: DEMO_EVENT_CATEGORIES[11],
        title: 'Community Archive & Heritage Photo Digitization (Demo)',
        description:
          'Synthetic demo cultural preservation session indexing regional manuscripts and oral history notes.',
        location: 'Mandi House Annex, New Delhi',
        isRemote: false,
        status: 'published',
        startDays: 14,
        durationHours: 4,
        deadlineDays: 12,
        creditAwardMode: 'per_event',
        creditsOffered: 14,
        maxCreditsPerEvent: 14,
        maxVolunteers: 15,
        requiredSkills: ['Documentation'],
      },
      {
        ngoUser: ngo2,
        category: DEMO_EVENT_CATEGORIES[12],
        title: 'Rural Solar Microgrid Survey & Awareness (Demo)',
        description:
          'Synthetic demo field survey assisting village panchayats with solar street-lamp maintenance logs.',
        location: 'Ramanagara Rural Cluster, Karnataka',
        isRemote: false,
        status: 'published',
        startDays: 18,
        durationHours: 6,
        deadlineDays: 15,
        creditAwardMode: 'per_hour',
        creditsOffered: 5,
        maxCreditsPerEvent: 30,
        maxVolunteers: 20,
        requiredSkills: ['Field Logistics', 'Water Testing'],
      },
      {
        ngoUser: ngo3,
        category: DEMO_EVENT_CATEGORIES[13],
        title: 'Braille & Tactile Learning Kit Preparation (Demo)',
        description:
          'Synthetic demo draft event preparing tactile science study kits for inclusive classrooms.',
        location: 'Vijayawada Resource Center',
        isRemote: false,
        status: 'draft',
        startDays: 22,
        durationHours: 4,
        deadlineDays: 20,
        creditAwardMode: 'per_event',
        creditsOffered: 15,
        maxCreditsPerEvent: 15,
        maxVolunteers: 14,
        requiredSkills: ['Sign Language Basics'],
      },
      {
        ngoUser: ngo3,
        category: DEMO_EVENT_CATEGORIES[14],
        title: 'Regional Voluntary Blood Donation Drive (Demo Cancelled)',
        description:
          'Synthetic demo event cancelled due to municipal venue rescheduling prior to volunteer check-in.',
        location: 'Vijayawada Civic Auditorium',
        isRemote: false,
        status: 'cancelled',
        startDays: 5,
        durationHours: 6,
        deadlineDays: 3,
        creditAwardMode: 'per_event',
        creditsOffered: 20,
        maxCreditsPerEvent: 20,
        maxVolunteers: 25,
        requiredSkills: ['Triage Support'],
        cancellationReason: 'Municipal venue rescheduled for public utility maintenance (Demo).',
      },
    ];

    const createdEvents: Array<InstanceType<typeof Event>> = [];
    for (const spec of eventSpecs) {
      const startDate = daysFromNow(spec.startDays);
      const endDate = daysFromNow(spec.startDays, spec.durationHours);
      const registrationDeadline = daysFromNow(spec.deadlineDays);
      const ev = await Event.create({
        ngoUserId: spec.ngoUser._id,
        title: spec.title,
        description: spec.description,
        category: spec.category,
        location: spec.location,
        isRemote: spec.isRemote,
        startDate,
        endDate,
        registrationDeadline,
        maxVolunteers: spec.maxVolunteers,
        registeredCount: 0,
        creditAwardMode: spec.creditAwardMode,
        creditsOffered: spec.creditsOffered,
        maxCreditsPerEvent: spec.maxCreditsPerEvent,
        requiredSkills: spec.requiredSkills,
        status: spec.status,
        publishedAt: spec.status !== 'draft' ? daysFromNow(-30) : null,
        completedAt: spec.status === 'completed' ? endDate : null,
        cancelledAt: spec.status === 'cancelled' ? daysFromNow(-1) : null,
        cancellationReason: spec.cancellationReason || '',
      });
      createdEvents.push(ev);
    }

    const stu1 = createdStudents[0].user;
    const stu2 = createdStudents[1].user;
    const stu3 = createdStudents[2].user;
    const stu4 = createdStudents[3].user;

    // 6. Registrations (approved, pending, rejected, cancelled)
    type RegKey = string;
    const regMap = new Map<RegKey, InstanceType<typeof Registration>>();
    const approvedCountByEvent = new Map<string, number>();

    async function addRegistration(params: {
      event: InstanceType<typeof Event>;
      student: InstanceType<typeof User>;
      status: 'approved' | 'pending' | 'rejected' | 'cancelled';
      note?: string;
      rejectionReason?: string;
      cancellationReason?: string;
    }) {
      const reg = await Registration.create({
        eventId: params.event._id,
        studentUserId: params.student._id,
        status: params.status,
        motivationNote: params.note || 'Excited to contribute to this synthetic demo drive.',
        registeredAt: daysFromNow(-27),
        reviewedByNgoId:
          params.status === 'approved' || params.status === 'rejected'
            ? params.event.ngoUserId
            : null,
        reviewedAt:
          params.status === 'approved' || params.status === 'rejected'
            ? daysFromNow(-26)
            : null,
        rejectionReason: params.rejectionReason || '',
        cancelledAt: params.status === 'cancelled' ? daysFromNow(-25) : null,
        cancellationReason: params.cancellationReason || '',
      });
      regMap.set(`${String(params.event._id)}:${String(params.student._id)}`, reg);
      if (params.status === 'approved') {
        const key = String(params.event._id);
        approvedCountByEvent.set(key, (approvedCountByEvent.get(key) || 0) + 1);
      }
      return reg;
    }

    // Completed events (0..5)
    await addRegistration({event: createdEvents[0], student: stu1, status: 'approved'});
    await addRegistration({event: createdEvents[0], student: stu2, status: 'approved'});
    await addRegistration({event: createdEvents[0], student: stu3, status: 'approved'});
    await addRegistration({event: createdEvents[1], student: stu1, status: 'approved'});
    await addRegistration({event: createdEvents[1], student: stu3, status: 'approved'});
    await addRegistration({event: createdEvents[2], student: stu2, status: 'approved'});
    await addRegistration({event: createdEvents[2], student: stu4, status: 'approved'});
    await addRegistration({event: createdEvents[3], student: stu1, status: 'approved'});
    await addRegistration({event: createdEvents[3], student: stu4, status: 'approved'});
    await addRegistration({event: createdEvents[4], student: stu1, status: 'approved'});
    await addRegistration({event: createdEvents[4], student: stu2, status: 'approved'});
    await addRegistration({event: createdEvents[5], student: stu4, status: 'approved'});

    // Ongoing events (6..7) - includes marked (unverified) attendance cases
    await addRegistration({event: createdEvents[6], student: stu4, status: 'approved'});
    await addRegistration({event: createdEvents[7], student: stu3, status: 'approved'});

    // Published upcoming events (8..12) - mix of approved, pending, rejected, cancelled
    await addRegistration({event: createdEvents[8], student: stu1, status: 'approved'});
    await addRegistration({event: createdEvents[8], student: stu2, status: 'pending'});
    await addRegistration({event: createdEvents[9], student: stu3, status: 'approved'});
    await addRegistration({
      event: createdEvents[9],
      student: stu4,
      status: 'rejected',
      rejectionReason: 'Shift capacity allocated to local campus cohort (Demo).',
    });
    await addRegistration({
      event: createdEvents[10],
      student: stu1,
      status: 'cancelled',
      cancellationReason: 'Exam schedule overlap (Demo).',
    });
    await addRegistration({event: createdEvents[11], student: stu4, status: 'approved'});

    for (const ev of createdEvents) {
      const count = approvedCountByEvent.get(String(ev._id)) || 0;
      if (count > 0) {
        ev.registeredCount = count;
        await ev.save();
      }
    }

    // 7. Tasks across statuses
    const taskDefs = [
      {
        event: createdEvents[0],
        student: stu1,
        title: 'Coordinate morning workbook distribution',
        status: 'completed' as const,
        priority: 'high' as const,
        completionNote: 'Distributed 60 reading kits and logged attendance sheets (Demo).',
      },
      {
        event: createdEvents[1],
        student: stu3,
        title: 'Collect dissolved-oxygen samples at north bank',
        status: 'completed' as const,
        priority: 'high' as const,
        completionNote: 'Logged 4 GPS sampling checkpoints (Demo).',
      },
      {
        event: createdEvents[6],
        student: stu4,
        title: 'Prepare large-print reading roster',
        status: 'in_progress' as const,
        priority: 'medium' as const,
      },
      {
        event: createdEvents[8],
        student: stu1,
        title: 'Set up spreadsheet templates for participant check-in',
        status: 'assigned' as const,
        priority: 'medium' as const,
      },
    ];
    for (const t of taskDefs) {
      await Task.create({
        eventId: t.event._id,
        ngoUserId: t.event.ngoUserId,
        assignedToStudentId: t.student._id,
        title: t.title,
        description: `Synthetic demo task for ${t.event.title}.`,
        priority: t.priority,
        status: t.status,
        dueDate: daysFromNow(3),
        completionNote: t.completionNote || '',
        completedAt: t.status === 'completed' ? daysFromNow(-2) : null,
      });
    }

    // 8. Attendance (verified + marked unverified) & Immutable Credit Ledger
    const attendanceDocs: Array<{
      att: InstanceType<typeof Attendance>;
      event: InstanceType<typeof Event>;
      student: InstanceType<typeof User>;
      creditTx: InstanceType<typeof CreditTransaction> | null;
      netCredits: number;
      shouldIssueCert?: boolean;
      shouldRevokeCert?: boolean;
      revokeReason?: string;
    }> = [];

    async function recordAttendanceAndCredits(params: {
      event: InstanceType<typeof Event>;
      student: InstanceType<typeof User>;
      status: 'present' | 'absent';
      verificationStatus: 'verified' | 'marked';
      hoursServed: number;
      issueCredit: boolean;
      reverseCredit?: boolean;
      reversalReason?: string;
      shouldIssueCert?: boolean;
      shouldRevokeCert?: boolean;
      revokeReason?: string;
    }) {
      const att = await Attendance.create({
        eventId: params.event._id,
        studentUserId: params.student._id,
        markedByNgoId: params.event.ngoUserId,
        status: params.status,
        hoursServed: params.hoursServed,
        notes: 'Synthetic demo attendance log.',
        markedAt: params.event.endDate,
        verificationStatus: params.verificationStatus,
        verifiedByNgoId:
          params.verificationStatus === 'verified' ? params.event.ngoUserId : null,
        verifiedAt:
          params.verificationStatus === 'verified' ? daysFromNow(-1) : null,
        verificationNotes:
          params.verificationStatus === 'verified'
            ? 'Verified by NGO coordinator (Demo).'
            : 'Pending NGO verification — unverified hours.',
      });

      let earnedTx: InstanceType<typeof CreditTransaction> | null = null;
      let netCredits = 0;

      if (params.issueCredit) {
        const calcHours = params.hoursServed > 0 ? params.hoursServed : 4;
        const calc = calculateVolunteerCredits({
          creditAwardMode: params.event.creditAwardMode,
          creditsOffered: params.event.creditsOffered,
          maxCreditsPerEvent: params.event.maxCreditsPerEvent,
          attendanceStatus: 'present',
          verificationStatus: 'verified',
          hoursServed: calcHours,
        });
        earnedTx = await CreditTransaction.create({
          studentUserId: params.student._id,
          eventId: params.event._id,
          attendanceId: att._id,
          awardedByNgoId: params.event.ngoUserId,
          credits: calc.credits,
          type: 'earned',
          ruleApplied: calc.ruleApplied,
          reason: `Synthetic demo credits for verified participation in '${params.event.title}'.`,
        });
        netCredits = calc.credits;

        if (params.reverseCredit) {
          await CreditTransaction.create({
            studentUserId: params.student._id,
            eventId: params.event._id,
            attendanceId: att._id,
            awardedByNgoId: params.event.ngoUserId,
            credits: -calc.credits,
            type: 'reversal',
            reversedTransactionId: earnedTx._id,
            ruleApplied: calc.ruleApplied,
            reason:
              params.reversalReason ||
              'Synthetic demo attendance reversal — sign-in sheet mismatch.',
          });
          netCredits = 0;
        }
      }

      attendanceDocs.push({
        att,
        event: params.event,
        student: params.student,
        creditTx: earnedTx,
        netCredits,
        shouldIssueCert: params.shouldIssueCert,
        shouldRevokeCert: params.shouldRevokeCert,
        revokeReason: params.revokeReason,
      });
    }

    // Verified present + credits + certificates
    await recordAttendanceAndCredits({
      event: createdEvents[0],
      student: stu1,
      status: 'present',
      verificationStatus: 'verified',
      hoursServed: 6,
      issueCredit: true,
      shouldIssueCert: true,
    });
    await recordAttendanceAndCredits({
      event: createdEvents[0],
      student: stu2,
      status: 'present',
      verificationStatus: 'verified',
      hoursServed: 5,
      issueCredit: true,
      shouldIssueCert: true,
    });
    // Eligible participant without issued certificate yet (ready for NGO preview/issuance test)
    await recordAttendanceAndCredits({
      event: createdEvents[0],
      student: stu3,
      status: 'present',
      verificationStatus: 'verified',
      hoursServed: 4,
      issueCredit: true,
      shouldIssueCert: false,
    });
    await recordAttendanceAndCredits({
      event: createdEvents[1],
      student: stu1,
      status: 'present',
      verificationStatus: 'verified',
      hoursServed: 5,
      issueCredit: true,
      shouldIssueCert: true,
    });
    await recordAttendanceAndCredits({
      event: createdEvents[1],
      student: stu3,
      status: 'present',
      verificationStatus: 'verified',
      hoursServed: 5,
      issueCredit: true,
      shouldIssueCert: true,
    });
    // Reversed attendance + reversed credits + revoked certificate demonstration
    await recordAttendanceAndCredits({
      event: createdEvents[2],
      student: stu2,
      status: 'absent',
      verificationStatus: 'verified',
      hoursServed: 0,
      issueCredit: true,
      reverseCredit: true,
      reversalReason:
        'Demo audit: attendance corrected to absent after post-event log reconciliation.',
      shouldRevokeCert: true,
      revokeReason:
        'Automatic demo revocation following attendance and credit reversal.',
    });
    await recordAttendanceAndCredits({
      event: createdEvents[2],
      student: stu4,
      status: 'present',
      verificationStatus: 'verified',
      hoursServed: 4,
      issueCredit: true,
      shouldIssueCert: true,
    });
    await recordAttendanceAndCredits({
      event: createdEvents[3],
      student: stu1,
      status: 'present',
      verificationStatus: 'verified',
      hoursServed: 4,
      issueCredit: true,
      shouldIssueCert: true,
    });
    // Unverified ('marked') present attendance rows: zero credits issued, excluded from verified hours total
    await recordAttendanceAndCredits({
      event: createdEvents[6],
      student: stu4,
      status: 'present',
      verificationStatus: 'marked',
      hoursServed: 3,
      issueCredit: false,
    });
    await recordAttendanceAndCredits({
      event: createdEvents[7],
      student: stu3,
      status: 'present',
      verificationStatus: 'marked',
      hoursServed: 2.5,
      issueCredit: false,
    });

    // Reconcile StudentProfile.totalCredits from CreditTransaction ledger
    for (const {user, profile} of createdStudents) {
      const txs = await CreditTransaction.find({studentUserId: user._id}).lean();
      const balance = roundCredits(
        Math.max(
          0,
          txs.reduce((sum, tx) => sum + Number(tx.credits || 0), 0)
        )
      );
      if (balance !== profile.totalCredits) {
        profile.totalCredits = balance;
        await profile.save();
      }
    }

    // 9. Certificates (issued & revoked with valid HMAC verificationHash)
    const studentProfileByUserId = new Map(
      createdStudents.map((s) => [String(s.user._id), s.profile])
    );
    const ngoProfileByUserId = new Map(
      createdNgos.map((n) => [String(n.user._id), n.profile])
    );
    const studentUserById = new Map(
      createdStudents.map((s) => [String(s.user._id), s.user])
    );
    const ngoUserById = new Map(
      createdNgos.map((n) => [String(n.user._id), n.user])
    );

    let certSeq = 900001;
    let certCount = 0;
    let firstIssuedCertCode = '';
    let firstRevokedCertCode = '';

    for (const row of attendanceDocs) {
      if (!row.shouldIssueCert && !row.shouldRevokeCert) continue;

      const reg = regMap.get(`${String(row.event._id)}:${String(row.student._id)}`);
      const stuProfile = studentProfileByUserId.get(String(row.student._id));
      const ngoProfile = ngoProfileByUserId.get(String(row.event.ngoUserId));
      const stuUser = studentUserById.get(String(row.student._id));
      const ngoUser = ngoUserById.get(String(row.event.ngoUserId));
      if (!reg || !stuProfile || !ngoProfile || !stuUser || !ngoUser) continue;

      const certificateCode = `VOL-CERT-2026-${String(certSeq++).padStart(6, '0')}`;
      const issuedAt = daysFromNow(-2);
      const snapshotHours = row.shouldRevokeCert ? 4 : row.att.hoursServed;
      const snapshotCredits = row.shouldRevokeCert
        ? Math.abs(Number(row.creditTx?.credits || 16))
        : row.netCredits;

      const verificationHash = computeCertificateVerificationHash({
        certificateCode,
        eventId: row.event._id,
        studentUserId: stuUser._id,
        ngoUserId: ngoUser._id,
        attendanceId: row.att._id,
        registrationId: reg._id,
        hoursServed: snapshotHours,
        creditsEarned: snapshotCredits,
        issuedAt,
        signatoryName: ngoProfile.authorizedSignatoryName,
        signatoryDesignation: ngoProfile.authorizedSignatoryDesignation,
      });

      const isRevoked = Boolean(row.shouldRevokeCert);
      await Certificate.create({
        certificateCode,
        eventId: row.event._id,
        studentUserId: stuUser._id,
        ngoUserId: ngoUser._id,
        issuedByUserId: ngoUser._id,
        attendanceId: row.att._id,
        registrationId: reg._id,
        studentPlatformId: stuUser.uniquePlatformId || '',
        ngoPlatformId: ngoUser.uniquePlatformId || '',
        studentName: stuProfile.fullName,
        ngoName: ngoProfile.organizationName,
        signatoryName: ngoProfile.authorizedSignatoryName,
        signatoryDesignation: ngoProfile.authorizedSignatoryDesignation,
        eventTitle: row.event.title,
        eventStartDate: row.event.startDate,
        eventEndDate: row.event.endDate,
        hoursServed: snapshotHours,
        creditsEarned: snapshotCredits,
        issuedAt,
        verificationHash,
        status: isRevoked ? 'revoked' : 'issued',
        revokedAt: isRevoked ? daysFromNow(-1) : null,
        revokedByUserId: isRevoked ? ngoUser._id : null,
        revocationReason: isRevoked
          ? row.revokeReason || 'Synthetic demo revocation.'
          : '',
      });

      certCount++;
      if (!isRevoked && !firstIssuedCertCode) {
        firstIssuedCertCode = certificateCode;
      }
      if (isRevoked && !firstRevokedCertCode) {
        firstRevokedCertCode = certificateCode;
      }
    }

    // 10. Notifications
    const notifications = [
      {
        recipientUserId: stu1._id,
        title: 'Certificate Issued (Demo)',
        message: `Certificate ${firstIssuedCertCode} was issued for Weekend Foundational Literacy Camp (Demo).`,
        type: 'certificate' as const,
        isRead: false,
        relatedEntityId: firstIssuedCertCode,
      },
      {
        recipientUserId: stu2._id,
        title: 'Certificate Revoked After Attendance Audit (Demo)',
        message: `Certificate ${firstRevokedCertCode} was automatically revoked after attendance correction.`,
        type: 'certificate' as const,
        isRead: false,
        relatedEntityId: firstRevokedCertCode,
      },
      {
        recipientUserId: stu4._id,
        title: 'Attendance Marked — Pending Verification (Demo)',
        message: '3 hours were marked for Assisted Living Companion & Reading Hour (Demo). Credits apply after verification.',
        type: 'attendance' as const,
        isRead: false,
        relatedEntityId: String(createdEvents[6]._id),
      },
      {
        recipientUserId: ngo1._id,
        title: 'New Volunteer Application Pending Review (Demo)',
        message: 'Diya Nair (Demo) applied for Women Micro-Enterprise Accounting Bootcamp (Demo).',
        type: 'event' as const,
        isRead: false,
        relatedEntityId: String(createdEvents[8]._id),
      },
      {
        recipientUserId: adminUser._id,
        title: '2 Synthetic NGO Applications Awaiting Manual Review (Demo)',
        message: 'Review uploaded registration proofs against official registries in the Verification Queue.',
        type: 'verification' as const,
        isRead: false,
        relatedEntityId: String(createdNgos[4].user._id),
      },
    ];
    await Notification.insertMany(notifications);

    // 11. Audit Logs (tagged with demoSeed: true)
    const auditLogs = [
      {
        actorUserId: adminUser._id,
        actorRole: 'admin' as const,
        action: 'DEMO_SEED_INITIALIZED',
        targetUserId: adminUser._id,
        details: {
          demoSeed: true,
          demoMarker: DEMO_SOURCE_MARKER,
          categoriesSeeded: DEMO_EVENT_CATEGORIES.length,
        },
        ipAddress: '127.0.0.1',
      },
      {
        actorUserId: adminUser._id,
        actorRole: 'admin' as const,
        action: 'ADMIN_NGO_VERIFICATION_LOGGED',
        targetUserId: ngo1._id,
        details: {
          demoSeed: true,
          source: 'MCA',
          result: 'verified',
        },
        ipAddress: '127.0.0.1',
      },
      {
        actorUserId: ngo1._id,
        actorRole: 'ngo' as const,
        action: 'CERTIFICATE_ISSUED',
        targetUserId: stu1._id,
        details: {
          demoSeed: true,
          certificateCode: firstIssuedCertCode,
        },
        ipAddress: '127.0.0.1',
      },
      {
        actorUserId: ngo3._id,
        actorRole: 'ngo' as const,
        action: 'CERTIFICATE_REVOKED',
        targetUserId: stu2._id,
        details: {
          demoSeed: true,
          certificateCode: firstRevokedCertCode,
          trigger: 'attendance_or_credit_reversal',
        },
        ipAddress: '127.0.0.1',
      },
    ];
    await AuditLog.insertMany(auditLogs);

    const creditTxCount = await CreditTransaction.countDocuments({
      studentUserId: {$in: createdStudents.map((s) => s.user._id)},
    });

    log(
      `[VOLUNTEERLY Demo Seed] Seeded ${createdEvents.length} events across ${DEMO_EVENT_CATEGORIES.length} categories into '${config.databaseName}'.`
    );
    log(
      `[VOLUNTEERLY Demo Seed] Sample accounts -> Admin: ${adminEmail} | Student: ${stu1.email} | NGO: ${ngo1.email}`
    );
    if (generatedAtRuntime) {
      log(
        `[VOLUNTEERLY Demo Seed] Ephemeral demo password generated for this run: ${demoPlainPassword}`
      );
    }

    return {
      databaseName: config.databaseName,
      alreadySeeded: false,
      demoMarker: DEMO_SOURCE_MARKER,
      categoriesCovered: DEMO_EVENT_CATEGORIES.length,
      counts: {
        users: 1 + createdStudents.length + createdNgos.length,
        students: createdStudents.length,
        ngos: createdNgos.length,
        events: createdEvents.length,
        registrations: regMap.size,
        tasks: taskDefs.length,
        attendance: attendanceDocs.length,
        creditTransactions: creditTxCount,
        certificates: certCount,
        verificationLogs: verificationLogCount,
        notifications: notifications.length,
        auditLogs: auditLogs.length,
      },
      sampleAccounts: {
        adminEmail,
        studentEmail: stu1.email,
        ngoEmail: ngo1.email,
        issuedCertificateCode: firstIssuedCertCode,
        revokedCertificateCode: firstRevokedCertCode,
      },
    };
  } finally {
    if (shouldConnect && mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

const isCliEntry =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCliEntry) {
  runDemoSeed().catch((err) => {
    const rawMsg = err instanceof Error ? err.message : String(err);
    console.error('[VOLUNTEERLY Demo Seed] Failed:', sanitizeLogText(rawMsg));
    process.exit(1);
  });
}
