import React, { useState, useEffect } from 'react';
import Navigation from './components/Navigation';
import AuthModal from './components/AuthModal';
import PublicWall from './components/PublicWall';
import NewIssueModal from './components/NewIssueModal';
import ConfidentialVault from './components/ConfidentialVault';
import RepOperationsDesk from './components/RepOperationsDesk';
import ResolvedArchive from './components/ResolvedArchive';
import MyComplaints from './components/MyComplaints';
import IssueDetailsModal from './components/IssueDetailsModal';
import { DEPARTMENT_INFO } from './data/mockData';
import { onAuthChange, signOutUser, isRepresentativeUser } from './services/auth';
import {
  subscribeActivePublicIssues,
  subscribeAllPublicIssues,
  subscribeUserGrievances,
  createPublicIssue,
  createPrivateGrievance,
  toggleUpvote,
  checkUserVote
} from './services/db';
import { firebaseConfigError, isFirebaseConfigured } from './services/firebase';
import { AlertCircle, Info, ExternalLink } from 'lucide-react';

export default function App() {
  // Session State from Firebase Auth
  const [currentUser, setCurrentUser] = useState(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [pendingAuthUser, setPendingAuthUser] = useState(null);

  // Tab State: 'public' | 'my_complaints' | 'confidential' | 'archive' | 'operations'
  const [activeTab, setActiveTab] = useState('public');

  // Issues & Grievances State (Real-time Firestore)
  const [issues, setIssues] = useState([]);
  const [isIssuesLoading, setIsIssuesLoading] = useState(true);
  const [issuesError, setIssuesError] = useState(null);

  const [vaults, setVaults] = useState([]);
  const [repIssues, setRepIssues] = useState([]);

  // Upvote Tracking dictionary: { [issueId]: boolean }
  const [userVotes, setUserVotes] = useState({});

  // User-facing Notification Toast State
  const [notification, setNotification] = useState(null); // { message: string, type: 'error' | 'success' | 'info' }

  const showNotification = (message, type = 'info') => {
    setNotification({ message, type });
    setTimeout(() => {
      setNotification((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  };

  // Modals
  const [isNewIssueOpen, setIsNewIssueOpen] = useState(false);
  const [newIssueInitialMode, setNewIssueInitialMode] = useState(null);
  const [selectedIssueForModal, setSelectedIssueForModal] = useState(null);

  // 1. Subscribe to Firebase Authentication (Runs once on mount)
  useEffect(() => {
    const unsubscribe = onAuthChange(
      (user) => {
        setCurrentUser(user);
        setIsAuthLoading(false);
      },
      (error) => {
        setIsAuthLoading(false);
        if (error.code === 'auth/email-not-verified' && error.user) {
          setPendingAuthUser(error.user);
          setIsAuthOpen(true);
          return;
        }
        showNotification(error.message || 'Firebase authentication could not be validated.', 'error');
      }
    );

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // Dedicated role protection effect
  useEffect(() => {
    if (!isRepresentativeUser(currentUser) && activeTab === 'operations') {
      setActiveTab('public');
    }
  }, [currentUser, activeTab]);

  // 2. Subscribe to Active Public Issues
  useEffect(() => {
    setIsIssuesLoading(true);
    const unsubscribe = subscribeActivePublicIssues(
      (loadedIssues) => {
        setIssues(loadedIssues);
        setIsIssuesLoading(false);
      },
      (err) => {
        setIssuesError(err);
        setIsIssuesLoading(false);
      }
    );

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // 3. Subscribe to Confidential Grievances (for currentUser)
  useEffect(() => {
    if (!currentUser) {
      setVaults([]);
      return;
    }

    const unsubscribe = subscribeUserGrievances(
      currentUser,
      (loadedVaults) => {
        setVaults(loadedVaults);
      },
      () => {
        // Handled silently
      }
    );

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [currentUser]);

  // 3b. Subscribe to All Public Issues (for Representative Desk)
  useEffect(() => {
    if (!isRepresentativeUser(currentUser)) {
      setRepIssues([]);
      return;
    }

    const unsubscribe = subscribeAllPublicIssues(
      (loaded) => {
        setRepIssues(loaded);
      },
      () => {
        // Handled silently
      }
    );

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [currentUser]);

  // 4. Update User Votes state when currentUser or issues change
  useEffect(() => {
    if (!currentUser || issues.length === 0) {
      setUserVotes({});
      return;
    }

    let isMounted = true;
    const fetchVotes = async () => {
      const votesMap = {};
      for (const issue of issues) {
        const hasVoted = await checkUserVote(issue.id, currentUser);
        votesMap[issue.id] = hasVoted;
      }
      if (isMounted) setUserVotes(votesMap);
    };

    fetchVotes();
    return () => {
      isMounted = false;
    };
  }, [currentUser, issues]);

  // Handle +1 Upvoting
  const handleUpvote = async (issueId) => {
    if (!currentUser) {
      setIsAuthOpen(true);
      return;
    }

    try {
      const result = await toggleUpvote(issueId, currentUser);
      setUserVotes((prev) => ({
        ...prev,
        [issueId]: result.hasVoted
      }));
    } catch (err) {
      showNotification(err.message || 'Error recording upvote. Please try again.', 'error');
    }
  };

  // Submit Public Concern
  const handleCreatePublicIssue = async (newIssueData) => {
    if (!currentUser) {
      setIsAuthOpen(true);
      return;
    }
    await createPublicIssue(newIssueData, currentUser);
  };

  // Submit Private Grievance
  const handleCreatePrivateGrievance = async (newGrievanceData) => {
    if (!currentUser) {
      setIsAuthOpen(true);
      return;
    }
    await createPrivateGrievance(newGrievanceData, currentUser);
    setActiveTab('confidential');
  };

  // Sign Out Handler
  const handleLogout = async () => {
    try {
      await signOutUser();
      setCurrentUser(null);
      if (activeTab === 'operations' || activeTab === 'my_complaints') {
        setActiveTab('public');
      }
    } catch (error) {
      showNotification(error.message || 'Unable to sign out. Please try again.', 'error');
    }
  };

  // Helper to open new issue modal with requested mode
  const handleOpenNewIssue = (mode = null) => {
    if (!currentUser) {
      setIsAuthOpen(true);
    } else {
      setNewIssueInitialMode(mode);
      setIsNewIssueOpen(true);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#FAF9F6] text-[#102A56] font-sans antialiased bg-noticeboard-pattern selection:bg-[#087F8C] selection:text-white flex flex-col justify-between">
      
      {/* Accessibility Skip Link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2.5 focus:bg-teal-700 focus:text-white focus:font-semibold focus:rounded-xl focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-white"
      >
        Skip to main content
      </a>

      {/* Global Interactive Notification Toast Banner */}
      {notification && (
        <aside
          role={notification.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`fixed top-4 right-4 z-50 max-w-md p-4 rounded-xl shadow-lg border flex items-center justify-between gap-3 animate-fadeIn ${
            notification.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : notification.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-teal-50 border-teal-200 text-teal-900'
          }`}
        >
          <div className="flex items-center gap-2.5 text-[14px] font-medium">
            <AlertCircle className={`w-5 h-5 shrink-0 ${notification.type === 'error' ? 'text-rose-600' : 'text-teal-600'}`} />
            <span>{notification.message}</span>
          </div>
          <button
            onClick={() => setNotification(null)}
            aria-label="Dismiss notification"
            className="p-1 rounded-lg hover:bg-black/5 text-slate-500 hover:text-slate-800 transition-colors"
          >
            <span className="text-lg leading-none">&times;</span>
          </button>
        </aside>
      )}

      {/* Configuration errors keep Firebase-backed authentication unavailable. */}
      {firebaseConfigError && (
        <aside
          aria-label="Configuration Alert"
          className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-xs text-amber-900"
        >
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Info className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                <strong>Firebase Setup Required:</strong> {firebaseConfigError}{' '}
                {!isFirebaseConfigured && import.meta.env.DEV
                  ? 'Development-only demo sign-in is enabled; demo data is local and is not an authenticated Firebase session.'
                  : 'Authentication remains unavailable until Firebase is correctly configured.'}
              </span>
            </div>
            <a
              href="https://console.firebase.google.com"
              target="_blank"
              rel="noreferrer"
              className="font-bold underline text-amber-950 inline-flex items-center gap-1 shrink-0"
            >
              <span>Firebase Console</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </aside>
      )}

      {/* Main App Container */}
      <div className="relative flex flex-col flex-1">
        {/* Navigation Bar */}
        <Navigation
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          currentUser={currentUser}
          onOpenAuth={() => setIsAuthOpen(true)}
          onLogout={handleLogout}
          onOpenNewModal={() => handleOpenNewIssue(null)}
          publicIssuesCount={issues.length}
          confidentialCount={vaults.length}
        />

        {/* Dynamic Content Views */}
        <main
          id="main-content"
          tabIndex="-1"
          className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 focus:outline-none"
        >
          
          {/* VIEW 1: Community Complaint Wall */}
          {activeTab === 'public' && (
            <PublicWall
              issues={issues}
              isLoading={isIssuesLoading}
              error={issuesError}
              currentUser={currentUser}
              userVotes={userVotes}
              onUpvote={handleUpvote}
              onOpenNewModal={() => handleOpenNewIssue('public')}
              onOpenRepTriage={(issue) => {
                if (isRepresentativeUser(currentUser)) {
                  setActiveTab('operations');
                }
              }}
              onOpenAuth={() => setIsAuthOpen(true)}
            />
          )}

          {/* VIEW 2: My Personal Complaints */}
          {activeTab === 'my_complaints' && (
            <MyComplaints
              currentUser={currentUser}
              publicIssues={issues}
              privateGrievances={vaults}
              onSelectPublicIssue={(issue) => setSelectedIssueForModal(issue)}
              onSelectPrivateGrievance={(g) => {
                setActiveTab('confidential');
              }}
              onOpenNewModal={() => handleOpenNewIssue(null)}
              onOpenAuth={() => setIsAuthOpen(true)}
            />
          )}

          {/* VIEW 3: Confidential Vault */}
          {activeTab === 'confidential' && (
            <ConfidentialVault
              currentUser={currentUser}
              onOpenAuth={() => setIsAuthOpen(true)}
              onOpenNewModal={(mode) => handleOpenNewIssue(mode || 'private')}
            />
          )}

          {/* VIEW 4: Resolved Issues Archive */}
          {activeTab === 'archive' && (
            <ResolvedArchive
              currentUser={currentUser}
              onOpenAuth={() => setIsAuthOpen(true)}
            />
          )}

          {/* VIEW 5: Representative Operations Desk (Protected) */}
          {activeTab === 'operations' && isRepresentativeUser(currentUser) && (
            <RepOperationsDesk
              issues={repIssues.length > 0 ? repIssues : issues}
              vaults={vaults}
              currentUser={currentUser}
              onSelectVaultToReply={() => setActiveTab('confidential')}
            />
          )}
        </main>

        {/* Professional Light Theme Institutional Footer */}
        <footer className="border-t border-slate-200 bg-white py-8 px-4 sm:px-6 lg:px-8 text-xs text-slate-500 font-sans mt-12">
          <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6 text-center md:text-left">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-slate-50 border border-slate-200 p-1 flex items-center justify-center shrink-0 shadow-xs">
                <img
                  src="/logo.png"
                  alt="Government Engineering College Sreekrishnapuram Palakkad Institutional Crest and Department of Electronics & Communication Engineering Logo"
                  className="w-full h-full object-contain"
                />
              </div>
              <div>
                <div className="text-navy-900 font-bold text-xs">
                  ECE Connect • {DEPARTMENT_INFO.shortInstitution}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 font-normal">
                  {DEPARTMENT_INFO.department} • {DEPARTMENT_INFO.institution}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-4 text-[11px] text-slate-500">
              <span className="font-semibold text-navy-900">APJ Abdul Kalam Technological University (KTU)</span>
              <span>•</span>
              <span>Palakkad, Kerala</span>
              <span>•</span>
              <span className="text-teal-700 font-medium">Department Grievance & Facility Portal</span>
            </div>
          </div>
        </footer>
      </div>

      {/* Institutional Authentication Modal */}
      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => {
          setIsAuthOpen(false);
          setPendingAuthUser(null);
        }}
        pendingUser={pendingAuthUser}
        onAuthSuccess={(user) => {
          if (user) {
            setCurrentUser(user);
            if (isRepresentativeUser(user)) {
              setActiveTab('operations');
            } else {
              setActiveTab('public');
            }
          }
          setIsAuthOpen(false);
        }}
      />

      {/* Dual Public/Private Reporting Modal */}
      <NewIssueModal
        isOpen={isNewIssueOpen}
        onClose={() => setIsNewIssueOpen(false)}
        onSubmitPublic={handleCreatePublicIssue}
        onSubmitPrivate={handleCreatePrivateGrievance}
        currentUser={currentUser}
        initialMode={newIssueInitialMode}
      />

      {/* Issue Details Modal */}
      {selectedIssueForModal && (
        <IssueDetailsModal
          isOpen={Boolean(selectedIssueForModal)}
          issue={selectedIssueForModal}
          currentUser={currentUser}
          hasUpvoted={Boolean(userVotes[selectedIssueForModal.id])}
          onClose={() => setSelectedIssueForModal(null)}
          onUpvote={handleUpvote}
          onOpenAuth={() => setIsAuthOpen(true)}
        />
      )}
    </div>
  );
}
