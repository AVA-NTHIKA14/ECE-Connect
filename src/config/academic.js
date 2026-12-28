// ECE Connect — Academic settings.
//
// UPDATE THIS FILE when a new term starts or a batch changes semester. No other file
// hardcodes semester names or batch years.
//
// Batch code = the two digits after "pkd" (pkd23yyec001 -> "23").

export const ACADEMIC_TERM = {
  // Shown in headers and reports. Change it each term.
  label: 'Academic year 2026–27',
};

// Semester each batch is in for ACADEMIC_TERM.
export const BATCHES = {
  '23': { semester: 'S8', label: 'Semester 8 (Final Year)', batchYear: '2023–2027', rollRange: '001–075' },
  '24': { semester: 'S6', label: 'Semester 6 (Third Year)', batchYear: '2024–2028', rollRange: '001–075' },
  '25': { semester: 'S4', label: 'Semester 4 (Second Year)', batchYear: '2025–2029', rollRange: '001–075' },
  '26': { semester: 'S2', label: 'Semester 2 (First Year)', batchYear: '2026–2030', rollRange: '001–075' }
};

// Used for any roll that does not match a configured batch.
export const DEFAULT_BATCH = { semester: 'UG', label: 'ECE Student', batchYear: 'UG Batch' };

/**
 * Human-readable list of the accepted batches, for validation messages.
 * Example: "pkd23ec001-075 / pkd23yyec001-075 (S8), ..."
 */
export function describeBatches() {
  return Object.entries(BATCHES)
    .map(([code, info]) => {
      const range = `ec${info.rollRange.split('–')[0]}-${info.rollRange.split('–')[1]}`;
      const formats = ['23', '24', '25', '26'].includes(code)
        ? `pkd${code}${range} / pkd${code}yy${range}`
        : `pkd${code}${range}`;
      return `${formats} (${info.semester})`;
    })
    .join(', ');
}
