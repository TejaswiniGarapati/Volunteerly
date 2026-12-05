import type {IAutomatedChecks} from '../models/VerificationLog.ts';

const NGO_REG_PATTERN = /^[A-Z0-9][A-Z0-9\-\/\.]{3,58}[A-Z0-9]$/i;

export function runAutomatedNgoChecks(params: {
  registrationNumber: string;
  duplicateRegFound: boolean;
  docsCount: number;
}): IAutomatedChecks {
  const trimmed = params.registrationNumber.trim();
  const regFormatValid = NGO_REG_PATTERN.test(trimmed);
  const docsUploadedValid = params.docsCount >= 1;

  const notesParts: string[] = [];
  notesParts.push(
    regFormatValid
      ? 'Registration number matches expected alphanumeric format.'
      : 'Registration number format is unusual or invalid.'
  );
  notesParts.push(
    params.duplicateRegFound
      ? 'Duplicate registration number detected in MongoDB.'
      : 'No duplicate registration number found in platform records.'
  );
  notesParts.push(
    docsUploadedValid
      ? `${params.docsCount} supporting legal document(s) stored privately in Cloudinary.`
      : 'No supporting legal documents uploaded.'
  );

  return {
    regFormatValid,
    duplicateRegFound: params.duplicateRegFound,
    docsUploadedValid,
    notes: notesParts.join(' '),
    checkedAt: new Date(),
  };
}
