// Short notices shown on specific pages, and the Privacy Policy shown from the footer and sign-up.
// Full Terms of Use text is in terms.js.

export const RESPONSIBLE_REPORTING_CONFIRMATION =
  'I confirm this is a genuine academic or student concern, that the details are accurate to the best of my knowledge, and that I will not use this platform to target, threaten or harass anyone.';

export const ANONYMOUS_REPORTING_GUIDELINES =
  'Anonymity protects students who genuinely need to raise a concern. It must never be used for revenge, harassment or to target someone. Anonymous reports are still subject to the Terms of Use.';

export const RESPECTFUL_COMMUNICATION_GUIDELINES =
  'Keep messages respectful and about the concern. Do not share other people\'s personal details or photographs, do not try to identify anonymous students, and do not share this conversation outside authorised channels.';

export const PRIVACY_POLICY = {
  title: 'Privacy Policy',
  intro: ['This notice explains who can see what on ECE Connect.'],
  sections: [
    {
      title: 'What is public and what is private',
      items: [
        'Public complaints appear on the community wall. If you choose anonymous posting, your name and roll number are hidden from everyone on the wall, including the representative.',
        'Confidential cases are visible only to you and the department representative.'
      ]
    },
    {
      title: 'Who can see what',
      items: [
        'Anyone visiting the wall can see public complaint text, stages and counts.',
        'The representative can see confidential cases and their messages.',
        'The representative cannot see who posted an anonymous public complaint.',
        'The administrator role, which manages representative access, cannot see complaint or case content.',
        'Firebase project administrators can read stored data through the Firebase console. This is a technical limit of the hosting service, not a feature of ECE Connect, so console access is restricted to authorised people.'
      ]
    },
    {
      title: 'Storage and security',
      text: 'Data is stored with Google Firebase and protected by access rules. Uploaded files are not supported at present.'
    },
    {
      title: 'Your records',
      text: 'To ask for a correction or removal of your records, contact the department. The contact details are published by the department.'
    }
  ]
};
