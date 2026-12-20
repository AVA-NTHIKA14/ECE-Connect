# ECE Connect — Student Grievance & Facility Portal

> Department of Electronics & Communication Engineering  
> Government Engineering College Sreekrishnapuram Palakkad (GECP), Kerala

---

## Overview

**ECE Connect** is a responsive web application engineered for the Department of Electronics & Communication Engineering at **Government Engineering College Sreekrishnapuram Palakkad (GECP)**. It provides a transparent, accountable platform for addressing departmental facility maintenance, laboratory equipment upkeep, and sensitive student academic/welfare matters through a dual-stream architecture.

---

## Core Capabilities

### 1. Dual-Stream Grievance Mechanism

- **Stream A: Public Community Complaint Wall**
  - Transparent tracking for issues affecting department classrooms and laboratories:
    - *EC 1st Year Class*, *2nd Year EC Class*, *3rd Year EC Class*, *4th Year Class*
    - *Analog Circuit Lab*, *Advanced Communication Lab*, *Basic Electronics Lab*, *Digital Circuits Lab*
  - **"+1 Affects Me"** collective student upvoting to elevate priorities for urgent breakdowns.
  - **4-Stage Milestone Stepper**: `Reported` → `Acknowledged` → `In Progress` → `Resolved`.
  - Filter by category (Laboratory, Classroom AV, Department Facility, KTU Academics) and stage.
  - Threaded community observations and comments for peer updates.

- **Stream B: Confidential Welfare Vault**
  - Dedicated, non-public advisory channel between authenticated students and authorized ECE department staff.
  - Verified complainant identification (Student Name, KTU Roll Number, Batch Semester, Institutional Email) enables direct verification of attendance records, medical condonation documents, and re-totaling requests.
  - End-to-end 2-way real-time message stream for direct representative guidance.

### 2. Representative Operations Desk

- Protected operations dashboard for accounts assigned the representative or administrator role.
- Real-time grievance triage queue with quick stage updates and resolution logging.
- Official **CLOSED** audit stamp with resolution notes, moving verified cases to the permanent **Resolved Archive**.
- Department requisition indent generator (`IND-GECP-XXXX`) for lab equipment repairs and faculty coordination.
- Dedicated responses panel to reply to confidential student welfare inquiries.

### 3. Institutional Authentication & Security

- Student registration email validation is restricted to active student batches:
  - **S7 (Final Year)**: `pkd23ec001`–`pkd23ec075@gecskp.ac.in`
  - **S5 (Third Year)**: `pkd24ec001`–`pkd24ec075@gecskp.ac.in`
  - **S3 (Second Year)**: `pkd25ec001`–`pkd25ec075@gecskp.ac.in`
  - **S1 (First Year)**: `pkd26ec001`–`pkd26ec075@gecskp.ac.in`
- External email domains (`@gmail.com`, `@yahoo.com`) are automatically rejected.
- Firebase Authentication with email verification and Cloud Firestore real-time persistence.
- Staff sign in with their own Firebase Authentication account; the application grants dashboard access from the account's Firestore role, not a shared passkey or hardcoded email.

### Department Staff Access

1. Create or use an individual Firebase Authentication account for each staff member.
2. In Firebase Console, copy that account's UID and create `roles/{UID}` in Firestore.
3. Add a string field named `role` with value `representative` or `administrator`.

The representative and administrator roles both open the department operations dashboard and can access confidential grievances. Students without an assigned role use the regular student experience. Role documents are managed through Firebase Console or a trusted administrative process; client-side writes are denied by Firestore rules.

Enable the Email/Password sign-in provider in Firebase Authentication and require users to verify their institutional email. Authentication state is reloaded and its ID token refreshed before the client grants app access; the Firestore and Storage rules also require the verified token claim. The `roles/{UID}` document is the trusted source for staff authorization. Do not let clients create or edit role documents.

### Firebase Configuration & Rules

Copy `.env.example` to `.env.local` and replace each placeholder with the matching Firebase web-app configuration value. Production authentication fails closed if any required setting is missing or Firebase cannot initialize. The local demo sign-in is available only in Vite development mode with no Firebase configuration; it is in-memory and grants student-only access.

The Firebase project must have Authentication, Cloud Firestore, and Cloud Storage enabled. Storage rules read `roles/{UID}` and `private_grievances/{grievanceId}` through Firebase's cross-service rules integration, so keep Firestore and Storage in the same project and deploy both rule files together. Public issue records and comments must not contain email addresses.

Before deploying the privacy rules, back up Firestore and review existing public data. In the Firestore Console, remove `authorEmail` and any email-valued `closedBy` field from every `public_issues/{issueId}` document; replace email-valued `statusHistory[].updatedBy` entries with a neutral role label; remove `authorEmail` from documents in each `public_issues/{issueId}/comments` subcollection; and replace email-valued comment `authorName` fields with a neutral label. Review other public fields for copied email addresses before saving. For larger collections, use a reviewed, least-privilege Admin SDK migration that backs up each document, removes only those public email fields, and logs document IDs and changed field names (not email values). Deploying these rules does not redact existing data, and this repository has not changed remote Firestore records.

After selecting the correct Firebase project, deploy the rules from this directory with:

```bash
firebase deploy --only firestore:rules,storage --project <PROJECT_ID>
```

This command is provided for administrators; it is not run automatically by the app.

### 4. Design & Usability

- **Authentic Noticeboard Aesthetic**: Clean, light physical paper theme with pin accents, KTU branding, and clear visual hierarchy.
- **Universal Responsiveness**: Adaptive layouts optimized across mobile phones (320px–430px), tablets (768px–1024px), laptops, and desktop monitors.
- **Lucide Iconography**: Clear, consistent Lucide React icons across all views with zero AI-generated emojis.

---

## Tech Stack

- **Framework**: React 18 + Vite 6
- **Styling**: Tailwind CSS
- **Icons**: Lucide React
- **Backend / Database**: Google Firebase (Authentication, Cloud Firestore & Cloud Storage)
- **Deployment**: Node.js / Vite Static Build

---

## Getting Started

```bash
# Clone the repository
git clone https://github.com/AVA-NTHIKA14/ECE-Connect.git

# Enter project directory
cd ECE-Connect

# Install dependencies
npm install

# Configure Firebase
cp .env.example .env.local
# Edit .env.local with your Firebase web app settings

# Start development server
npm run dev

# Build for production
npm run build
```

---

## Institutional Metadata

- **Institution**: Government Engineering College Sreekrishnapuram Palakkad (GECP)
- **Department**: Department of Electronics & Communication Engineering
- **Affiliation**: APJ Abdul Kalam Technological University (KTU)
- **Location**: Palakkad, Kerala 679513
