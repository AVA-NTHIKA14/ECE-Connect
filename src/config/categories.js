// Labels for confidential case categories. "other" shows the free-text note the student wrote.
export const PRIVATE_CATEGORY_LABELS = {
  attendance: 'KTU Attendance Shortage & Condonation',
  academics: 'Internal Marks Re-totaling & Verification',
  medical: 'Medical Certificate & Leave Review',
  welfare: 'Emergency Financial Aid & Book-Bank',
  personal: 'Personal Student Welfare & Support'
};

export function privateCategoryLabel(item) {
  if (item?.category === 'other') return item.categoryNote || 'Other';
  return PRIVATE_CATEGORY_LABELS[item?.category] || item?.category || '';
}
