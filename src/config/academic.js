// ECE Connect — Academic settings.
//
// UPDATE THIS FILE when a new term starts or a batch changes semester. No other file
// hardcodes semester names or batch years.
//
// Batch code = the two digits after "pkd" in a roll email (pkd23ec001 -> "23").

export const ACADEMIC_TERM = {
  // Shown in headers and reports. Change it each term.
  label: 'Academic year 2026–27',
};

// Semester each batch is in for ACADEMIC_TERM.
export const BATCHES = {
  '23': { semester: 'S7', label: 'Semester 7 (Final Year)', batchYear: '2023–2027', rollRange: '001–075' },
  '24': { semester: 'S5', label: 'Semester 5 (Third Year)', batchYear: '2024–2028', rollRange: '001–075' },
  '25': { semester: 'S3', label: 'Semester 3 (Second Year)', batchYear: '2025–2029', rollRange: '001–075' },
  '26': { semester: 'S1', label: 'Semester 1 (First Year)', batchYear: '2026–2030', rollRange: '001–075' }
};

// Used for any roll that does not match a configured batch.
export const DEFAULT_BATCH = { semester: 'UG', label: 'ECE Student', batchYear: 'UG Batch' };

/**
 * Human-readable list of the accepted batches, for validation messages.
 * Example: "pkd23ec001-075 (S7), pkd24ec001-075 (S5), ..."
 */
export function describeBatches() {
  return Object.entries(BATCHES)
    .map(([code, info]) => `pkd${code}ec${info.rollRange.split('–')[0]}-${info.rollRange.split('–')[1]} (${info.semester})`)
    .join(', ');
}
