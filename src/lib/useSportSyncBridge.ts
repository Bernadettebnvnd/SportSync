'use client';
/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/refs, react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useMatchiStore } from './store';
import {
  CommunityGame,
  Venue,
  Match,
  UserPredictionWager,
  BadgeItem,
  AvatarId,
  SportType,
} from '../mock/types';
import { SportType as DbSportType, SkillLevel } from '../types';
import { getSupabaseClient, isSupabaseConfigured } from './supabase';
import { updatePlayerProfile } from './services/auth';
import { markSessionDeleted } from './services/sessions';
import { addNotification, resetNotificationCache, broadcastNotification } from './notifications';
import {
  isGameExpired,
  isSessionExpired,
  filterActiveGames,
  findOverlappingJoinedGame,
} from './utils/gameExpiration';
import { buildVenueSummaryFromDb, extractVenueDetails, normalizeVenuePhotos } from './utils/venueDetails';
import {
  formatManilaDateLabel,
  formatTime12h,
  formatTimeRange12h,
  toManilaIsoTimestamp,
} from './datetime';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getDeletedGameTombstones(): { ids: Set<string>; titles: Set<string> } {
  const ids = new Set<string>();
  const titles = new Set<string>();
  if (typeof window === 'undefined') return { ids, titles };
  try {
    const raw = localStorage.getItem('sportsync_deleted_game_ids');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((item: any) => {
          if (typeof item === 'string') {
            ids.add(item);
          } else if (item && typeof item === 'object') {
            if (item.id) ids.add(item.id);
            if (item.sessionId) ids.add(item.sessionId);
          }
        });
      }
    }
  } catch {}
  return { ids, titles };
}

export function markGameDeleted(gameId: string, _gameTitle?: string, sessionId?: string) {
  if (typeof window === 'undefined' || !gameId) return;
  try {
    const existingRaw = localStorage.getItem('sportsync_deleted_game_ids');
    const existing: Array<{ id: string; sessionId?: string } | string> = existingRaw ? JSON.parse(existingRaw) : [];
    const updated = [
      ...existing.filter((item) => (typeof item === 'string' ? item !== gameId : item.id !== gameId)),
      { id: gameId, sessionId },
    ];
    localStorage.setItem('sportsync_deleted_game_ids', JSON.stringify(updated));
  } catch (err) {
    console.warn('Failed to mark game as deleted:', err);
  }
}

/**
 * Generate a cryptographically strong, collision-free unique game ID.
 */
export function generateUniqueGameId(prefix: string = 'cg'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  const timestamp = Date.now();
  const randomSuffix = Math.random().toString(36).substring(2, 10);
  const perfNow = typeof performance !== 'undefined' ? Math.floor(performance.now() * 1000) : 0;
  return `${prefix}_${timestamp}_${perfNow}_${randomSuffix}`;
}

export interface SportSyncBookingItem {
  id: string;
  bookingReference?: string;
  venue: Venue;
  court: string;
  date: string;
  time: string;
  price: number;
  status: 'pending' | 'confirmed' | 'completed' | 'cancelled' | 'rejected' | 'no_show';
  notes?: string;
  rejectionReason?: string;
  createdAt: string;
}

// Backward compatibility type alias
export type SidelineBookingItem = SportSyncBookingItem;

export const DEFAULT_BADGES: BadgeItem[] = [
  {
    id: 'oracle_vision',
    title: 'Oracle Vision',
    desc: 'Place 3 live match predictions in Match Center',
    icon: '🔮',
    category: 'predictions',
    progress: 2,
    maxProgress: 3,
    unlocked: false,
    claimed: false,
    rewardXp: 200,
  },
  {
    id: 'tactical_gambit',
    title: 'High Roller',
    desc: 'Wager 100+ XP on a live prediction with odds',
    icon: '🎲',
    category: 'predictions',
    progress: 0,
    maxProgress: 1,
    unlocked: false,
    claimed: false,
    rewardXp: 150,
  },
  {
    id: 'squad_captain',
    title: 'Squad Captain',
    desc: 'Host a community pickup match on the feed',
    icon: '👑',
    category: 'community',
    progress: 1,
    maxProgress: 1,
    unlocked: true,
    claimed: false,
    rewardXp: 250,
  },
  {
    id: 'streak_master',
    title: 'Streak Master',
    desc: 'Maintain a 4-week active playing streak (1.5x XP Boost)',
    icon: '🔥',
    category: 'streaks',
    progress: 4,
    maxProgress: 4,
    unlocked: true,
    claimed: true,
    rewardXp: 200,
  },
  {
    id: 'floodlight_warrior',
    title: 'Floodlight Warrior',
    desc: 'Play 5 evening games under floodlights',
    icon: '⚡',
    category: 'matches',
    progress: 5,
    maxProgress: 5,
    unlocked: true,
    claimed: true,
    rewardXp: 100,
  },
  {
    id: 'clay_specialist',
    title: 'Clay Specialist',
    desc: 'Win 3 tennis matches on clay court',
    icon: '🎾',
    category: 'matches',
    progress: 3,
    maxProgress: 3,
    unlocked: true,
    claimed: true,
    rewardXp: 150,
  },
  {
    id: 'century_club',
    title: 'Century Club',
    desc: 'Reach 8,000 career Playmaker XP',
    icon: '🏆',
    category: 'matches',
    progress: 7240,
    maxProgress: 8000,
    unlocked: false,
    claimed: false,
    rewardXp: 300,
  },
  {
    id: 'playmaker_elite',
    title: 'Playmaker Elite',
    desc: 'Reach Level 20 Master Playmaker status',
    icon: '🌟',
    category: 'matches',
    progress: 18,
    maxProgress: 20,
    unlocked: false,
    claimed: false,
    rewardXp: 500,
  },
];

export const SQUAD_FRIENDS_BASE: Array<{
  rank: number;
  name: string;
  username: string;
  avatar: 'leo' | 'elena' | 'martin' | 'marcus' | 'kai' | 'jordan' | 'alex';
  xp: number;
  level: number;
  color: string;
}> = [];

export function getLevelTitle(level: number): string {
  if (level < 5) return 'Rookie Starter';
  if (level < 10) return 'Squad Contender';
  if (level < 15) return 'Midfield Tactician';
  if (level < 20) return 'Playmaker Visionary';
  if (level < 25) return 'Master Playmaker';
  return 'Living Legend';
}

/**
 * Detects mock template games and legacy prototype records so they can be purged.
 */
export function isMockGame(game: Partial<CommunityGame> | null | undefined): boolean {
  if (!game) return true;

  const mockIds = new Set([
    'cg1', 'cg2', 'cg3', 'cg4', 'cg5', 'cg6', 'cg7', 'cg8',
    'sess_test_01', 'sess_test_02', 'game_test_01', 'game_test_02',
  ]);
  if (game.id && (mockIds.has(game.id) || game.id.startsWith('sess_test_') || game.id.startsWith('session_test_'))) {
    return true;
  }
  if (game.sessionId && (mockIds.has(game.sessionId) || game.sessionId.startsWith('sess_test_') || game.sessionId.startsWith('session_test_'))) {
    return true;
  }

  const mockTitles = [
    'friday night smash',
    'open play queuing',
    'dinking & rally',
    'pickleball social rotation',
    'pickleball doubles social',
    'king of court',
    'king of the court',
    'rally rotation',
    '5v5: sunset game',
    'sunday morning league prep',
    'clay doubles friendly',
    '3v3 half-court runs',
    'casual friday night 5v5',
  ];
  const titleLower = (game.title || '').toLowerCase().trim();
  if (mockTitles.some((t) => titleLower.includes(t))) return true;

  return false;
}

/**
 * Formats session timestamps cleanly (e.g. "Today", "Active Now", "Tomorrow", "18:00").
 */
export function formatSessionDateTime(startTime?: string, status?: string): { date: string; time: string } {
  if (!startTime) {
    return { date: 'Today', time: '18:00' };
  }

  // Already a plain time string
  if (!startTime.includes('T') && !startTime.includes('-') && startTime.includes(':')) {
    return { date: 'Today', time: startTime };
  }

  try {
    const d = new Date(startTime);
    if (isNaN(d.getTime())) {
      return { date: 'Today', time: startTime };
    }

    const dateStr = formatManilaDateLabel(d);
    const timeStr = formatTime12h(startTime);

    return { date: dateStr, time: timeStr };
  } catch {
    return { date: 'Today', time: formatTime12h(startTime) };
  }
}

/**
 * Normalizes rotation and match format for compact card badges.
 */
export function getShortFormat(rotationFormat?: string, sport?: string): string {
  if (!rotationFormat) {
    const sp = (sport || '').toLowerCase();
    if (sp.includes('badminton') || sp.includes('pickleball') || sp.includes('tennis') || sp.includes('padel')) {
      return 'Doubles';
    }
    if (sp.includes('basket')) return '3v3';
    return '5v5';
  }
  const rf = rotationFormat.toLowerCase();
  if (rf.includes('doubles')) return 'Doubles';
  if (rf.includes('singles')) return 'Singles';
  if (rf.includes('3v3')) return '3v3';
  if (rf.includes('5v5')) return '5v5';
  if (rf.includes('7v7')) return '7v7';
  if (rf.includes('king')) return 'King of Court';
  if (rf.includes('rally')) return 'Rally Rotation';
  if (rotationFormat.length > 14) return 'Open Play';
  return rotationFormat;
}

export const INITIAL_USER_PROFILE = {
  id: undefined as string | undefined,
  name: 'Guest Player',
  username: '@guest',
  avatarId: 'alex' as const,
  level: 1,
  levelTitle: 'Rookie Starter',
  xp: 0,
  xpNextLevel: 1000,
  city: '',
  primarySport: '' as any,
  preferredSports: [] as string[],
  skillLevel: '',
  availability: '',
  onboardingCompleted: false,
  streakWeeks: 0,
  streakMultiplier: 1.0,
  predictionsCount: 0,
  predictionsWon: 0,
  matchesTotal: 0,
  wins: 0,
  goals: 0,
  assists: 0,
  winRate: '0%',
  mvpCount: 0,
  recentGames: [] as any[],
  favoriteTeams: [] as any[],
  isGuest: true,
};

export type SportSyncUserProfile = typeof INITIAL_USER_PROFILE;

export function formatSkillTier(rawSkill?: string): string {
  if (!rawSkill) return 'Beginner';
  const lower = rawSkill.toLowerCase().trim();
  if (lower === 'all_levels' || lower === 'all levels') return 'Beginner';
  if (lower === 'beginner') return 'Beginner';
  if (lower === 'casual') return 'Intermediate';
  if (lower === 'intermediate') return 'Intermediate';
  if (lower === 'advanced' || lower === 'competitive') return 'Advanced';
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function useSportSyncBridge() {
  const store = useMatchiStore();

  // 1. Dynamic user profile with XP and Gamification
  const [userProfile, setUserProfile] = useState(() => {
    const isLoggedOut = typeof window !== 'undefined' && localStorage.getItem('sportsync_logged_out') === 'true';
    const hasPendingOnboarding = typeof window !== 'undefined' && localStorage.getItem('sportsync_pending_onboarding') === 'true';
    const isStoreCompleted = Boolean(
      store.currentUser.onboarding_completed || store.currentUser.has_completed_onboarding
    );
    let localCompleted = false;
    if (typeof window !== 'undefined' && !isLoggedOut) {
      localCompleted = (
        localStorage.getItem('sportsync_onboarding_completed') === 'true' ||
        localStorage.getItem('matchi_onboarding_completed') === 'true'
      );
      const storedUserId = localStorage.getItem('sportsync_user_id') || '';
      const storedUserEmail = localStorage.getItem('sportsync_user_email') || '';
      const storedUserName = localStorage.getItem('sportsync_user_name') || '';
      const storedUserRole = localStorage.getItem('sportsync_user_role') || '';

      const saved = localStorage.getItem('sportsync_user_profile') || localStorage.getItem('sideline_user_profile');
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          const storedCity = localStorage.getItem('sportsync_user_city') || localStorage.getItem('sportsync_user_location');
          const storedSportsRaw = localStorage.getItem('sportsync_user_sports');
          let storedSports: string[] | null = null;
          if (storedSportsRaw) {
            try {
              const sp = JSON.parse(storedSportsRaw);
              if (Array.isArray(sp)) storedSports = sp.map((s) => s.charAt(0).toUpperCase() + s.slice(1));
            } catch {}
          }
          const finalCity = parsed.city || storedCity || store.currentUser.city || 'Naga City';

          const hasStaleDefaultSports = parsed.preferredSports?.length === 2 &&
            parsed.preferredSports.includes('Pickleball') &&
            parsed.preferredSports.includes('Badminton');

          const finalSports = (storedSports && storedSports.length > 0 && hasStaleDefaultSports)
            ? storedSports
            : (store.currentUser.preferred_sports && store.currentUser.preferred_sports.length > 0 && hasStaleDefaultSports
              ? store.currentUser.preferred_sports.map((s) => s.charAt(0).toUpperCase() + s.slice(1))
              : (parsed.preferredSports || storedSports || ['Football']));

          const storedSkill = localStorage.getItem('sportsync_user_skill');
          const storedAvailability = localStorage.getItem('sportsync_user_availability');
          const finalSkill = formatSkillTier(storedSkill || parsed.skillLevel || store.currentUser.skill_level);
          const finalAvailability = parsed.availability || storedAvailability || store.currentUser.availability || 'Weekday Evenings & Weekends';

          const resolvedId = (parsed.id && parsed.id !== 'usr_guest_01')
            ? parsed.id
            : ((store.currentUser.id && store.currentUser.id !== 'usr_guest_01')
                ? store.currentUser.id
                : (storedUserId && storedUserId !== 'usr_guest_01' ? storedUserId : ''));
          const resolvedEmail = parsed.email || store.currentUser.email || storedUserEmail || '';
          const isRealUser = Boolean(resolvedId || resolvedEmail);
          const resolvedName = (parsed.name && !['Guest', 'Guest Player'].includes(parsed.name.trim()))
            ? parsed.name
            : ((store.currentUser.full_name && !['Guest', 'Guest Player'].includes(store.currentUser.full_name.trim()))
                ? store.currentUser.full_name
                : ((storedUserName && !['Guest', 'Guest Player'].includes(storedUserName.trim()))
                    ? storedUserName
                    : (resolvedEmail ? resolvedEmail.split('@')[0] : (isRealUser ? 'Player' : 'Guest'))));
          const cleanHandle = (store.currentUser.nickname || resolvedName.split(' ')[0] || (resolvedEmail ? resolvedEmail.split('@')[0] : 'player'))
            .toLowerCase()
            .replace(/[^a-z0-9_]/g, '') || 'player';
          const resolvedUsername = (parsed.username && parsed.username !== '@guest')
            ? parsed.username
            : (isRealUser ? `@${cleanHandle}` : '@guest');

          const isExplicitlyDone = !hasPendingOnboarding && Boolean(parsed.onboardingCompleted || isStoreCompleted || localCompleted);
          const hasStoredProfileInfo = Boolean(
            !hasPendingOnboarding &&
            finalSports && finalSports.length > 0 &&
            finalCity &&
            resolvedName &&
            !['Guest', 'Guest Player', 'Player', 'SportSync Player', 'Google Player'].includes(resolvedName.trim()) &&
            store.currentUser.onboarding_completed !== false
          );
          const isProfileFinished = isExplicitlyDone || hasStoredProfileInfo;
          if (isProfileFinished) {
            try {
              localStorage.removeItem('sportsync_pending_onboarding');
              localStorage.setItem('sportsync_onboarding_completed', 'true');
            } catch {}
          }

          return {
            ...INITIAL_USER_PROFILE,
            ...parsed,
            id: resolvedId || parsed.id,
            email: resolvedEmail || parsed.email,
            name: resolvedName,
            username: resolvedUsername,
            role: parsed.role || store.currentUser.role || storedUserRole || 'player',
            city: finalCity,
            preferredSports: finalSports,
            primarySport: finalSports[0]?.toLowerCase() || parsed.primarySport || 'football',
            skillLevel: finalSkill,
            availability: finalAvailability,
            onboardingCompleted: isProfileFinished,
            isGuest: isRealUser ? false : Boolean(parsed.isGuest ?? true),
          };
        } catch {
          // ignore parsing error
        }
      }
    }

    const storedUserId = (!isLoggedOut && typeof window !== 'undefined') ? (localStorage.getItem('sportsync_user_id') || '') : '';
    const storedUserEmail = (!isLoggedOut && typeof window !== 'undefined') ? (localStorage.getItem('sportsync_user_email') || '') : '';
    const storedUserName = (!isLoggedOut && typeof window !== 'undefined') ? (localStorage.getItem('sportsync_user_name') || '') : '';
    const storedUserRole = (!isLoggedOut && typeof window !== 'undefined') ? (localStorage.getItem('sportsync_user_role') || '') : '';

    const effectiveId = (!isLoggedOut && store.currentUser.id && store.currentUser.id !== 'usr_guest_01')
      ? store.currentUser.id
      : (storedUserId && storedUserId !== 'usr_guest_01' ? storedUserId : '');
    const effectiveEmail = (!isLoggedOut && store.currentUser.email) ? store.currentUser.email : storedUserEmail;
    const effectiveFullName = (!isLoggedOut && store.currentUser.full_name && !['Guest', 'Guest Player'].includes(store.currentUser.full_name.trim()))
      ? store.currentUser.full_name
      : (storedUserName && !['Guest', 'Guest Player'].includes(storedUserName.trim())
          ? storedUserName
          : (effectiveEmail ? effectiveEmail.split('@')[0] : 'Player'));

    const isAuthenticated = !isLoggedOut && Boolean(effectiveId || effectiveEmail);
    const isOwner = store.currentUser.role === 'venue_owner' || store.currentUser.role === 'organizer' || storedUserRole === 'venue_owner' || storedUserRole === 'organizer' || storedUserRole === 'facility_owner';
    const isExplicitlyIncomplete = store.currentUser.onboarding_completed === false || hasPendingOnboarding;
    const hasExplicitCompletion = !isExplicitlyIncomplete && Boolean(isStoreCompleted || localCompleted);
    const hasRequiredPlayerFields = !isOwner && !isExplicitlyIncomplete && Boolean(
      store.currentUser.full_name &&
      !['Guest', 'Guest Player', 'Player', 'SportSync Player', 'Google Player'].includes(store.currentUser.full_name.trim()) &&
      Array.isArray(store.currentUser.preferred_sports) &&
      store.currentUser.preferred_sports.length > 0 &&
      store.currentUser.onboarding_completed === true
    );
    const completed = Boolean(!isExplicitlyIncomplete && (hasExplicitCompletion || hasRequiredPlayerFields));
    if (completed && typeof window !== 'undefined') {
      try {
        localStorage.removeItem('sportsync_pending_onboarding');
        localStorage.setItem('sportsync_onboarding_completed', 'true');
      } catch {}
    }
    const cleanHandle = (store.currentUser.nickname || effectiveFullName.split(' ')[0] || (effectiveEmail ? effectiveEmail.split('@')[0] : 'player'))
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '') || 'player';
    return {
      id: isAuthenticated ? (effectiveId || store.currentUser.auth_id || 'usr_auth') : undefined,
      email: isAuthenticated ? effectiveEmail : undefined,
      role: isAuthenticated ? (store.currentUser.role || storedUserRole || 'player') : undefined,
      name: isAuthenticated ? effectiveFullName : 'Guest',
      username: isAuthenticated ? `@${cleanHandle}` : '@guest',
      avatarId: 'alex' as const,
      level: 1,
      levelTitle: getLevelTitle(1),
      xp: 0,
      xpNextLevel: 1000,
      city: store.currentUser.city || (typeof window !== 'undefined' ? (localStorage.getItem('sportsync_user_city') || localStorage.getItem('sportsync_user_location')) : null) || (completed ? 'Naga City' : ''),
      primarySport: store.currentUser.primary_sport || (completed ? 'football' : ''),
      preferredSports: store.currentUser.preferred_sports && store.currentUser.preferred_sports.length > 0
        ? store.currentUser.preferred_sports.map((s) => s.charAt(0).toUpperCase() + s.slice(1))
        : (completed ? ['Football'] : []),
      skillLevel: formatSkillTier(
        (typeof window !== 'undefined' ? localStorage.getItem('sportsync_user_skill') : null) || store.currentUser.skill_level
      ),
      availability: (typeof window !== 'undefined' ? localStorage.getItem('sportsync_user_availability') : null) || store.currentUser.availability || (completed ? 'Weekday Evenings & Weekends' : ''),
      onboardingCompleted: completed,
      streakWeeks: store.currentUser.win_streak || 0,
      streakMultiplier: 1.0,
      predictionsCount: 0,
      predictionsWon: 0,
      matchesTotal: store.currentUser.matches_played || 0,
      wins: store.currentUser.matches_won || 0,
      goals: 0,
      assists: 0,
      winRate: '0%',
      mvpCount: 0,
      recentGames: [],
      favoriteTeams: [],
      isGuest: !isAuthenticated,
    };
  });

  const userProfileRef = useRef(userProfile);
  userProfileRef.current = userProfile;

  // Persist userProfile to localStorage (only for real authenticated users)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const isLoggedOut = localStorage.getItem('sportsync_logged_out') === 'true';
      const storedUserId = localStorage.getItem('sportsync_user_id') || '';
      const hasStoredAuth = !isLoggedOut && Boolean(storedUserId && storedUserId !== 'usr_guest_01');
      if (isLoggedOut || ((userProfile.isGuest || !userProfile.id || userProfile.name === 'Guest Player') && !hasStoredAuth)) {
        localStorage.removeItem('sportsync_user_profile');
        localStorage.removeItem('sideline_user_profile');
      } else if (!userProfile.isGuest && (userProfile.id || storedUserId)) {
        const persisted = {
          ...userProfile,
          id: userProfile.id || storedUserId,
          isGuest: false,
        };
        localStorage.setItem('sportsync_user_profile', JSON.stringify(persisted));
        localStorage.setItem('sideline_user_profile', JSON.stringify(persisted));
      }
    }
  }, [userProfile]);

  // Sync complete profile when store user updates
  useEffect(() => {
    const isLoggedOut = typeof window !== 'undefined' && localStorage.getItem('sportsync_logged_out') === 'true';
    if (isLoggedOut) return;

    const storedUserId = typeof window !== 'undefined' ? (localStorage.getItem('sportsync_user_id') || '') : '';
    const storedUserEmail = typeof window !== 'undefined' ? (localStorage.getItem('sportsync_user_email') || '') : '';
    const storedUserName = typeof window !== 'undefined' ? (localStorage.getItem('sportsync_user_name') || '') : '';
    const storedUserRole = typeof window !== 'undefined' ? (localStorage.getItem('sportsync_user_role') || '') : '';

    const isStoreGuest = !store.currentUser.id || store.currentUser.id === '' || store.currentUser.id === 'usr_guest_01' || store.currentUser.full_name === 'Guest Player';
    const isStoreAuthenticated = !isStoreGuest && Boolean(store.currentUser.id && store.currentUser.email);
    const hasStoredAuth = Boolean((storedUserId && storedUserId !== 'usr_guest_01') || storedUserEmail);
    const isAuthenticated = isStoreAuthenticated || hasStoredAuth;

    const hasPendingOnboarding = typeof window !== 'undefined' && (
      localStorage.getItem('sportsync_pending_onboarding') === 'true' ||
      sessionStorage.getItem('sportsync_just_registered') === 'true'
    );
    const isOwner = store.currentUser.role === 'venue_owner' || store.currentUser.role === 'organizer' || storedUserRole === 'venue_owner' || storedUserRole === 'organizer' || storedUserRole === 'facility_owner';
    const isExplicitlyIncomplete = store.currentUser.onboarding_completed === false || hasPendingOnboarding;
    const hasExplicitCompleted = !isExplicitlyIncomplete && Boolean(
      store.currentUser.onboarding_completed === true ||
      store.currentUser.has_completed_onboarding === true ||
      (typeof window !== 'undefined' && localStorage.getItem('sportsync_onboarding_completed') === 'true')
    );
    const hasRequiredPlayerFields = !isOwner && !isExplicitlyIncomplete && Boolean(
      store.currentUser.full_name &&
      !['Guest', 'Guest Player', 'Player', 'SportSync Player', 'Google Player'].includes(store.currentUser.full_name.trim()) &&
      Array.isArray(store.currentUser.preferred_sports) &&
      store.currentUser.preferred_sports.length > 0 &&
      store.currentUser.onboarding_completed === true
    );
    const isCompleted = !isExplicitlyIncomplete && (hasExplicitCompleted || hasRequiredPlayerFields);
    if (isCompleted && typeof window !== 'undefined') {
      try {
        localStorage.removeItem('sportsync_pending_onboarding');
        localStorage.setItem('sportsync_onboarding_completed', 'true');
      } catch {}
    }

    if (isAuthenticated) {
      setUserProfile((prev: any) => {
        const resolvedId = (store.currentUser.id && store.currentUser.id !== 'usr_guest_01')
          ? store.currentUser.id
          : (store.currentUser.auth_id || prev.id || storedUserId);
        const resolvedEmail = store.currentUser.email || prev.email || storedUserEmail;
        const resolvedName = (store.currentUser.full_name && !['Guest', 'Guest Player'].includes(store.currentUser.full_name.trim()))
          ? store.currentUser.full_name
          : ((prev.name && !['Guest', 'Guest Player'].includes(prev.name.trim()))
              ? prev.name
              : ((storedUserName && !['Guest', 'Guest Player'].includes(storedUserName.trim()))
                  ? storedUserName
                  : (resolvedEmail ? resolvedEmail.split('@')[0] : 'Player')));
        const cleanHandle = (store.currentUser.nickname || resolvedName.split(' ')[0] || (resolvedEmail ? resolvedEmail.split('@')[0] : 'player'))
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '') || 'player';
        const resolvedUsername = store.currentUser.nickname
          ? `@${store.currentUser.nickname.toLowerCase().replace(/[^a-z0-9_]/g, '')}`
          : ((prev.username && prev.username !== '@guest') ? prev.username : `@${cleanHandle}`);

        return {
          ...prev,
          id: resolvedId,
          email: resolvedEmail,
          name: resolvedName,
          username: resolvedUsername,
          role: (!isStoreGuest && store.currentUser.role) ? store.currentUser.role : (prev.role || storedUserRole || 'player'),
          city: 'Naga City',
          primarySport: (!isStoreGuest && store.currentUser.primary_sport) ? store.currentUser.primary_sport : (prev.primarySport || (isCompleted ? 'pickleball' : '')),
          preferredSports: (!isStoreGuest && store.currentUser.preferred_sports && store.currentUser.preferred_sports.length > 0)
            ? store.currentUser.preferred_sports.map((s) => s.charAt(0).toUpperCase() + s.slice(1))
            : (isCompleted ? prev.preferredSports : []),
          skillLevel: (() => {
            const stored = typeof window !== 'undefined' ? localStorage.getItem('sportsync_user_skill') : null;
            if (stored) return formatSkillTier(stored);
            if (!isStoreGuest && store.currentUser.skill_level && store.currentUser.skill_level !== 'all_levels') {
              return formatSkillTier(store.currentUser.skill_level);
            }
            return (prev.skillLevel && prev.skillLevel !== 'All_levels') ? prev.skillLevel : 'Beginner';
          })(),
          availability: (!isStoreGuest && store.currentUser.availability) || prev.availability || (typeof window !== 'undefined' ? localStorage.getItem('sportsync_user_availability') || 'Weekday Evenings & Weekends' : 'Weekday Evenings & Weekends'),
          onboardingCompleted: Boolean(isCompleted),
          matchesTotal: (!isStoreGuest ? store.currentUser.matches_played : undefined) ?? prev.matchesTotal,
          wins: (!isStoreGuest ? store.currentUser.matches_won : undefined) ?? prev.wins,
          streakWeeks: (!isStoreGuest ? store.currentUser.win_streak : undefined) ?? prev.streakWeeks,
          isGuest: false,
        };
      });
    }
  }, [
    store.currentUser.id,
    store.currentUser.auth_id,
    store.currentUser.email,
    store.currentUser.full_name,
    store.currentUser.nickname,
    store.currentUser.role,
    store.currentUser.city,
    store.currentUser.primary_sport,
    store.currentUser.preferred_sports,
    store.currentUser.skill_level,
    store.currentUser.onboarding_completed,
    store.currentUser.has_completed_onboarding,
    store.currentUser.matches_played,
    store.currentUser.matches_won,
    store.currentUser.win_streak,
  ]);

  // 2. Dynamic Community Pickup Games (real user-created & database sessions only)
  const [games, setGames] = useState<CommunityGame[]>(() => {
    const { ids: deletedIds } = getDeletedGameTombstones();
    const isGameDeleted = (g: CommunityGame) =>
      deletedIds.has(g.id) || (g.sessionId ? deletedIds.has(g.sessionId) : false);

    if (typeof window !== 'undefined') {
      localStorage.removeItem('sideline_community_games');
      const saved = localStorage.getItem('sportsync_community_games');
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const seenIds = new Set<string>();
            const deduped: CommunityGame[] = [];
            parsed.forEach((g: any) => {
              if (!g || !g.id || isMockGame(g) || isGameExpired(g)) return;
              // Drop legacy local-only cg_* games or orphaned games missing a real hostId
              if (String(g.id).startsWith('cg_') && (!g.sessionId || String(g.sessionId).startsWith('cg_'))) return;
              if (!g.hostId || g.hostId === 'host') return;
              if (!isGameDeleted(g) && !seenIds.has(g.id)) {
                const isInvalid = (val?: string | null) =>
                  !val || val.includes('Upper Deck') || val.includes('Pasig') || val.includes('Ortigas') || val === 'Community / Open Court' || val === 'Naga Sports Venue';
                let cleanLoc = !isInvalid(g.locationName) ? g.locationName : '';
                if (!cleanLoc) {
                  cleanLoc = !isInvalid(g.locationDetails) ? g.locationDetails : 'Metro Naga Sports Complex';
                }
                const cleanDetails = !isInvalid(g.locationDetails) ? g.locationDetails : cleanLoc;
                seenIds.add(g.id);
                deduped.push({
                  ...g,
                  locationName: cleanLoc,
                  locationDetails: cleanDetails,
                });
              }
            });
            if (deduped.length !== parsed.length) {
              localStorage.setItem('sportsync_community_games', JSON.stringify(deduped));
            }
            return deduped;
          }
        } catch {
          // ignore
        }
      }
    }
    return [];
  });

  const lastSerializedGamesRef = useRef<string>('');
  const recentlyCreatedGameIdsRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const cleanGames = games.filter((g) => !isMockGame(g) && !isGameExpired(g));
      const serialized = JSON.stringify(cleanGames);
      if (serialized !== lastSerializedGamesRef.current) {
        lastSerializedGamesRef.current = serialized;
        localStorage.setItem('sportsync_community_games', serialized);
      }
    }
  }, [games]);

  // Dynamic Matches initialized to empty array (no mock data fallback)
  const [matches, setMatches] = useState<Match[]>([]);

  // Sync store open play sessions into games feed (omits deleted / cancelled sessions and strictly deduplicates by ID)
  useEffect(() => {
    if (store.sessions.length > 0) {
      const { ids: deletedIds } = getDeletedGameTombstones();
      setGames((prev) => {
        const cleanPrev = prev.filter((g) => {
          if (!g || !g.id || isMockGame(g)) return false;
          if (deletedIds.has(g.id) || (g.sessionId && deletedIds.has(g.sessionId))) return false;
          if ((g as any).status === 'cancelled') return false;
          return true;
        });
        const seenIds = new Set(cleanPrev.map((g) => g.id));
        const seenSessionIds = new Set(cleanPrev.filter((g) => g.sessionId).map((g) => g.sessionId!));

        const updatedExisting = cleanPrev.map((g) => {
          const matchSession = store.sessions.find(
            (s) => s && (s.id === g.id || s.id === g.sessionId)
          );
          if (matchSession) {
            if (
              matchSession.status === 'cancelled' ||
              !matchSession.host_id ||
              !matchSession.host?.id ||
              matchSession.host.id === 'host'
            ) {
              return null;
            }
            const isUserHost = Boolean(
              (userProfile.id && matchSession.host_id === userProfile.id) ||
              ((matchSession.host as any)?.auth_id && userProfile.id && (matchSession.host as any).auth_id === userProfile.id) ||
              (matchSession.host?.id && userProfile.id && matchSession.host.id === userProfile.id) ||
              (userProfile.name && matchSession.host?.full_name && matchSession.host.full_name.trim().toLowerCase() === userProfile.name.trim().toLowerCase()) ||
              (userProfile.name && matchSession.host_id && matchSession.host_id.trim().toLowerCase() === userProfile.name.trim().toLowerCase()) ||
              (userProfile.name && matchSession.description && matchSession.description.toLowerCase().includes(`[host:${userProfile.name.trim().toLowerCase()}]`)) ||
              (userProfile.name && g.hostName && g.hostName.trim().toLowerCase() === userProfile.name.trim().toLowerCase()) ||
              (userProfile.id && g.hostId && g.hostId === userProfile.id)
            );
            const resolvedHostName = isUserHost
              ? userProfile.name
              : (matchSession.host?.full_name || matchSession.host?.nickname || g.hostName || 'Match Organizer');
            const resolvedHostAvatar = (matchSession.host?.avatar_url as any) || g.hostAvatar || 'alex';
            const relevantQueues = [
              ...(matchSession.queues || []),
              ...store.queues.filter((q) => q.session_id === matchSession.id),
            ];

            const seenMemberIds = new Set<string>();
            const seenMemberNames = new Set<string>();

            const queueMembers: { id?: string; name: string; avatar: any }[] = [];
            relevantQueues.forEach((q) => {
              if ((q.status as string) === 'cancelled' || (q.status as string) === 'left') return;
              const qName = q.user?.full_name || q.user?.nickname || (q.partner_names && q.partner_names[0]) || '';
              const normQName = qName.trim().toLowerCase();
              const qId = q.user?.id || q.user_id;

              if (qId && seenMemberIds.has(qId)) return;
              if (normQName && seenMemberNames.has(normQName)) return;

              if (qId) seenMemberIds.add(qId);
              if (normQName) seenMemberNames.add(normQName);

              queueMembers.push({
                id: qId,
                name: qName || 'Participant',
                avatar: (q.user?.avatar_url as any) || 'alex',
              });
            });

            const updatedMembers = queueMembers.length > 0 ? queueMembers : (g.members || []);
            const rawJoined = Math.max(updatedMembers.length, matchSession.current_players_count || 0);
            const spotsJoined = g.spotsTotal === null ? rawJoined : Math.min(g.spotsTotal, rawJoined);

            const cleanSessionNotes = (matchSession.description || '')
              .replace(/\[INVITE:.*?\]/gi, '')
              .replace(/\[HOST:.*?\]/gi, '')
              .replace(/\[LOCATION:.*?\]/gi, '')
              .replace(/\[LOC:.*?\]/gi, '')
              .replace(/\[COORDS:.*?\]/gi, '')
              .trim();

            const matchVenue = matchSession.venue_id
              ? store.venues.find((v) => v.id === matchSession.venue_id && v.name !== 'Community / Open Court')
              : undefined;
            const resolvedVenueSummary = g.venueSummary || (matchVenue ? buildVenueSummaryFromDb(matchVenue) : undefined);

            return {
              ...g,
              notes: g.notes || cleanSessionNotes,
              venueId: g.venueId || resolvedVenueSummary?.id,
              venueSummary: resolvedVenueSummary,
              hostName: resolvedHostName,
              hostAvatar: resolvedHostAvatar,
              hostId: matchSession.host_id || g.hostId,
              spotsJoined,
              members: updatedMembers,
            };
          }
          return g;
        }).filter(Boolean) as CommunityGame[];

        const added: CommunityGame[] = [];
        store.sessions.forEach((s) => {
          if (!s || !s.id || !s.host_id || s.host?.id === 'host') return;
          const venue = store.venues.find((v) => v.id === s.venue_id);
          if (isMockGame({ id: s.id, sessionId: s.id, title: s.title, locationName: venue?.name })) {
            return;
          }
          if (deletedIds.has(s.id) || s.status === 'cancelled' || isSessionExpired(s)) {
            return;
          }
          if (seenIds.has(s.id) || seenSessionIds.has(s.id)) {
            return;
          }
          seenIds.add(s.id);
          seenSessionIds.add(s.id);

          const hostMatch = s.description?.match(/\[HOST:(.*?)\]/i);
          const taggedHostName = hostMatch ? hostMatch[1].trim() : "";
          const isUserHost = Boolean(
            (userProfile.id && s.host_id === userProfile.id) ||
            ((s.host as any)?.auth_id && userProfile.id && (s.host as any).auth_id === userProfile.id) ||
            (s.host?.id && userProfile.id && s.host.id === userProfile.id) ||
            (userProfile.name && s.host?.full_name && s.host.full_name.trim().toLowerCase() === userProfile.name.trim().toLowerCase()) ||
            (userProfile.name && s.host_id && s.host_id.trim().toLowerCase() === userProfile.name.trim().toLowerCase()) ||
            (userProfile.name && taggedHostName && taggedHostName.toLowerCase() === userProfile.name.trim().toLowerCase())
          );
          const { date: formattedDate, time: formattedTime } = formatSessionDateTime(s.start_time, s.status);
          const shortFormat = getShortFormat(s.rotation_format, s.sport);
          const resolvedHostName = isUserHost
            ? userProfile.name
            : (s.host?.full_name || s.host?.nickname || 'Match Organizer');
          const resolvedHostAvatar = (s.host?.avatar_url as any) || 'alex';

          const relevantQueues = [
            ...(s.queues || []),
            ...store.queues.filter((q) => q.session_id === s.id),
          ];

          const seenMemberIds = new Set<string>();
          const seenMemberNames = new Set<string>();

          const queueMembers: { id?: string; name: string; avatar: any }[] = [];
          relevantQueues.forEach((q) => {
            if ((q.status as string) === 'cancelled' || (q.status as string) === 'left') return;
            const qName = q.user?.full_name || q.user?.nickname || (q.partner_names && q.partner_names[0]) || '';
            const normQName = qName.trim().toLowerCase();
            const qId = q.user?.id || q.user_id;

            if (qId && seenMemberIds.has(qId)) return;
            if (normQName && seenMemberNames.has(normQName)) return;

            if (qId) seenMemberIds.add(qId);
            if (normQName) seenMemberNames.add(normQName);

            queueMembers.push({
              id: qId,
              name: qName || 'Participant',
              avatar: (q.user?.avatar_url as any) || 'alex',
            });
          });

          const initialMembers = queueMembers;
          const resolvedSessionCap: number | null =
            s.max_players === null || s.max_players === undefined ? null : Number(s.max_players);
          const initialSpotsJoined =
            resolvedSessionCap === null
              ? initialMembers.length
              : Math.min(resolvedSessionCap, initialMembers.length);

          const locTagMatch = s.description?.match(/\[(?:LOCATION|LOC):(.*?)\]/i);
          const taggedLoc = locTagMatch ? locTagMatch[1].trim() : '';
          const coordsTagMatch = s.description?.match(/\[COORDS:(.*?)\]/i);
          let parsedCoords: [number, number] | undefined = undefined;
          if (coordsTagMatch) {
            try {
              parsedCoords = JSON.parse(coordsTagMatch[1]);
            } catch {}
          }

          const isInvalidLoc = (val?: string | null) =>
            !val ||
            val.includes('Upper Deck') ||
            val.includes('Pasig') ||
            val.includes('Ortigas') ||
            val === 'Community / Open Court' ||
            val === 'Naga Sports Venue';

          const resolvedVenueName = !isInvalidLoc(venue?.name) ? venue!.name : '';
          const cleanTagged = !isInvalidLoc(taggedLoc) ? taggedLoc : '';
          const cleanDetails = !isInvalidLoc(s.location_details) ? s.location_details : '';
          const resolvedLoc = cleanTagged || cleanDetails || resolvedVenueName || 'Metro Naga Sports Complex';
          const cleanSessionNotes = (s.description || '')
            .replace(/\[INVITE:.*?\]/gi, '')
            .replace(/\[HOST:.*?\]/gi, '')
            .replace(/\[LOCATION:.*?\]/gi, '')
            .replace(/\[LOC:.*?\]/gi, '')
            .replace(/\[COORDS:.*?\]/gi, '')
            .trim();

          const validAddedVenue = venue && venue.name !== 'Community / Open Court' ? venue : undefined;
          const addedVenueSummary = validAddedVenue ? buildVenueSummaryFromDb(validAddedVenue) : undefined;

          added.push({
            id: s.id,
            sessionId: s.id,
            sport: (s.sport ? s.sport.charAt(0).toUpperCase() + s.sport.slice(1) : 'Pickleball') as any,
            title: s.title,
            format: (shortFormat || s.rotation_format || '5v5') as any,
            skillLevel: (s.skill_level === 'all_levels' ? 'Casual' : 'Competitive') as any,
            date: formattedDate || 'Today',
            time: formatTimeRange12h(formattedTime || s.start_time || '18:00', s.ends_at ?? null),
            endTime: s.ends_at ? formatTime12h(s.ends_at) : null,
            startsAt: s.start_time || undefined,
            endsAt: s.ends_at ?? null,
            locationName: resolvedLoc,
            locationDetails: cleanDetails || cleanTagged || resolvedLoc,
            venueId: addedVenueSummary?.id,
            venueSummary: addedVenueSummary,
            coordinates: (s as any).coordinates || parsedCoords,
            distance: '0.9 km away',
            hostId: isUserHost ? userProfile.id : s.host_id,
            hostName: resolvedHostName,
            hostAvatar: resolvedHostAvatar,
            spotsTotal: resolvedSessionCap,
            spotsJoined: initialSpotsJoined,
            status: (
              s.status === 'full' || (resolvedSessionCap !== null && initialSpotsJoined >= resolvedSessionCap)
                ? 'full'
                : s.status === 'active'
                ? 'upcoming'
                : s.status || 'upcoming'
            ) as CommunityGame['status'],
            pricePerPlayer: Math.round((s.fee_cents || 0) / 100),
            notes: cleanSessionNotes || 'Verified SportSync session',
            isPublic: s.visibility ? s.visibility !== 'Invite' : true,
            visibility: (s.visibility as any) || 'Public',
            inviteCode: s.invite_code,
            members: initialMembers,
          });
        });
        // Structural equality check: if nothing changed, bail out and return prev to halt render cascade
        if (added.length === 0 && cleanPrev.length === updatedExisting.length) {
          const isIdentical = cleanPrev.every((prevGame, idx) => {
            const nextGame = updatedExisting[idx];
            if (!nextGame || prevGame.id !== nextGame.id) return false;
            if (prevGame.spotsJoined !== nextGame.spotsJoined) return false;
            if (prevGame.status !== nextGame.status) return false;
            if (prevGame.hostName !== nextGame.hostName) return false;
            if (prevGame.locationName !== nextGame.locationName) return false;
            if (prevGame.locationDetails !== nextGame.locationDetails) return false;
            const prevMembers = prevGame.members || [];
            const nextMembers = nextGame.members || [];
            if (prevMembers.length !== nextMembers.length) return false;
            return prevMembers.every((pm, mIdx) => {
              const nm = nextMembers[mIdx];
              return nm && (pm.id || pm.name) === (nm.id || nm.name);
            });
          });
          if (isIdentical) {
            return prev;
          }
        }

        return added.length > 0 ? [...added, ...updatedExisting] : updatedExisting;
      });
    }
  }, [store.sessions, store.queues, store.venues, userProfile.id, userProfile.name]);

  const rosterSyncCacheRef = useRef<Map<string, { timestamp: number; notFound?: boolean }>>(new Map());

  const syncSessionRoster = useCallback(
    async (sessionIdOrCode: string, force = false) => {
      if (!sessionIdOrCode) return;
      const cleanKey = sessionIdOrCode.trim();
      if (!cleanKey) return;

      const now = Date.now();
      const cached = rosterSyncCacheRef.current.get(cleanKey);

      // Debounce & cache: if already marked notFound, or queried within 60 seconds, skip
      if (!force && cached) {
        if (cached.notFound) return;
        if (now - cached.timestamp < 60000) return;
      }

      rosterSyncCacheRef.current.set(cleanKey, { timestamp: now, notFound: false });

      try {
        const res = await fetch(`/api/invitations?code=${encodeURIComponent(cleanKey)}`);
        if (res.status === 410) {
          rosterSyncCacheRef.current.set(cleanKey, { timestamp: now, notFound: true });
          setGames((prev) => prev.filter((g) => g.id !== cleanKey && g.sessionId !== cleanKey && g.inviteCode?.toUpperCase() !== cleanKey.toUpperCase()));
          if (typeof window !== 'undefined') {
            try {
              const raw = localStorage.getItem('sportsync_joined_games');
              if (raw) {
                const list = JSON.parse(raw);
                if (Array.isArray(list)) {
                  localStorage.setItem('sportsync_joined_games', JSON.stringify(list.filter((id) => id !== cleanKey)));
                }
              }
            } catch {}
            try {
              const rawGames = localStorage.getItem('sportsync_community_games');
              if (rawGames) {
                const list = JSON.parse(rawGames);
                if (Array.isArray(list)) {
                  localStorage.setItem('sportsync_community_games', JSON.stringify(list.filter((g: any) => g.id !== cleanKey && g.sessionId !== cleanKey && g.inviteCode?.toUpperCase() !== cleanKey.toUpperCase())));
                }
              }
            } catch {}
            window.dispatchEvent(new CustomEvent('sportsync:game-deleted', { detail: { gameId: cleanKey, sessionId: cleanKey } }));
          }
          return;
        }

        if (res.status === 404) {
          // 404 indicates invitation record not matched by this specific key.
          // NEVER mark as cancelled or deleted on 404; keep local active game intact.
          rosterSyncCacheRef.current.set(cleanKey, { timestamp: now, notFound: false });
          return;
        }

        if (res.ok) {
          const data = await res.json();
          if (data.deleted || data.session?.status === 'cancelled' || data.game?.status === 'cancelled') {
            rosterSyncCacheRef.current.set(cleanKey, { timestamp: now, notFound: true });
            setGames((prev) => prev.filter((g) => g.id !== cleanKey && g.sessionId !== cleanKey && g.inviteCode?.toUpperCase() !== cleanKey.toUpperCase()));
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('sportsync:game-deleted', { detail: { gameId: cleanKey, sessionId: cleanKey } }));
            }
            return;
          }
          const remoteGame = (data.game || data.session) as CommunityGame | undefined;
          if (data.success && remoteGame) {
            let updatedMatch: CommunityGame | null = null;
            setGames((prev) =>
              prev.map((g) => {
                const isMatch =
                  g.id === remoteGame.id ||
                  (remoteGame.sessionId && (g.sessionId === remoteGame.sessionId || g.id === remoteGame.sessionId)) ||
                  (remoteGame.inviteCode && g.inviteCode && g.inviteCode.toUpperCase() === remoteGame.inviteCode.toUpperCase());
                if (!isMatch) return g;

                const combinedMembersMap = new Map<string, { id?: string; name: string; avatar: any }>();
                (remoteGame.members || []).forEach((m) => combinedMembersMap.set(m.id || m.name, m));
                const combinedMembers = Array.from(combinedMembersMap.values());
                const updatedSpots = combinedMembers.length;

                const nextTotal = remoteGame.spotsTotal !== undefined ? remoteGame.spotsTotal : g.spotsTotal;
                const nextJoined =
                  nextTotal === null
                    ? updatedSpots
                    : Math.min(nextTotal as number, updatedSpots);
                const nextStatus =
                  remoteGame.status === 'full' || (nextTotal !== null && nextJoined >= (nextTotal as number))
                    ? 'full'
                    : remoteGame.status || g.status;

                const updated = {
                  ...g,
                  notes: remoteGame.notes !== undefined ? remoteGame.notes : g.notes,
                  title: remoteGame.title || g.title,
                  hostName: remoteGame.hostName || g.hostName,
                  hostAvatar: remoteGame.hostAvatar || g.hostAvatar,
                  hostId: remoteGame.hostId || g.hostId,
                  spotsTotal: nextTotal,
                  spotsJoined: nextJoined,
                  status: nextStatus,
                  members: combinedMembers,
                };
                updatedMatch = updated;
                return updated;
              })
            );
            if (updatedMatch && typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('sportsync:roster-updated', { detail: { game: updatedMatch } }));
            }
            return;
          }
        }
      } catch {}

      const supabase = getSupabaseClient();
      if (supabase && isSupabaseConfigured) {
        try {
          const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanKey);
          let dbSession: any = null;

          // 1. Query base session columns by ID if valid UUID
          if (isUuid) {
            try {
              const { data: byId } = await supabase
                .from('sessions')
                .select('*')
                .eq('id', cleanKey)
                .maybeSingle();
              if (byId) dbSession = byId;
            } catch {}
          }

          // 2. Query by invite_code safely
          if (!dbSession) {
            try {
              const { data: byCode } = await supabase
                .from('sessions')
                .select('*')
                .eq('invite_code', cleanKey)
                .limit(1)
                .maybeSingle();
              if (byCode) dbSession = byCode;
            } catch {}
          }

          // 3. Fallback: Query by description tag
          if (!dbSession) {
            try {
              const { data: byDesc } = await supabase
                .from('sessions')
                .select('*')
                .ilike('description', `%${cleanKey}%`)
                .limit(1)
                .maybeSingle();
              if (byDesc) dbSession = byDesc;
            } catch {}
          }

          if (dbSession) {
            if (!dbSession.host_id) {
              rosterSyncCacheRef.current.set(cleanKey, { timestamp: now, notFound: true });
              setGames((prev) =>
                prev.filter(
                  (g) => g.id !== dbSession.id && g.sessionId !== dbSession.id && g.id !== cleanKey && g.sessionId !== cleanKey
                )
              );
              if (typeof window !== 'undefined') {
                try {
                  const rawGames = localStorage.getItem('sportsync_community_games');
                  if (rawGames) {
                    const list = JSON.parse(rawGames);
                    if (Array.isArray(list)) {
                      localStorage.setItem(
                        'sportsync_community_games',
                        JSON.stringify(list.filter((g: any) => g.id !== dbSession.id && g.sessionId !== dbSession.id))
                      );
                    }
                  }
                } catch {}
                window.dispatchEvent(new CustomEvent('sportsync:game-deleted', { detail: { gameId: dbSession.id, sessionId: dbSession.id } }));
              }
              return;
            }

            // Fetch host separately without broken foreign key joins
            let hostUser: any = null;
            let hostLookupSucceeded = false;
            try {
              const { data: u, error: hostErr } = await supabase
                .from('users')
                .select('id, full_name, nickname, avatar_url')
                .eq('id', dbSession.host_id)
                .maybeSingle();
              if (!hostErr) hostLookupSucceeded = true;
              if (u) hostUser = u;
            } catch {}

            if (hostLookupSucceeded && !hostUser) {
              rosterSyncCacheRef.current.set(cleanKey, { timestamp: now, notFound: true });
              setGames((prev) =>
                prev.filter(
                  (g) => g.id !== dbSession.id && g.sessionId !== dbSession.id && g.id !== cleanKey && g.sessionId !== cleanKey
                )
              );
              if (typeof window !== 'undefined') {
                try {
                  const rawGames = localStorage.getItem('sportsync_community_games');
                  if (rawGames) {
                    const list = JSON.parse(rawGames);
                    if (Array.isArray(list)) {
                      localStorage.setItem(
                        'sportsync_community_games',
                        JSON.stringify(list.filter((g: any) => g.id !== dbSession.id && g.sessionId !== dbSession.id))
                      );
                    }
                  }
                } catch {}
                window.dispatchEvent(new CustomEvent('sportsync:game-deleted', { detail: { gameId: dbSession.id, sessionId: dbSession.id } }));
              }
              return;
            }

            // Fetch venue separately
            let venueData: any = null;
            if (dbSession.venue_id) {
              try {
                const { data: v } = await supabase
                  .from('venues')
                  .select('id, name, address, city')
                  .eq('id', dbSession.venue_id)
                  .maybeSingle();
                if (v) venueData = v;
              } catch {}
            }

            // Fetch roster separately from queues, session_participants, or game_rosters
            let queueMembers: Array<{ id?: string; name: string; avatar: any }> = [];

            // Try queues table
            try {
              const { data: queueData } = await supabase
                .from('queues')
                .select('id, user_id, queue_number, status, partner_names, joined_at')
                .eq('session_id', dbSession.id)
                .neq('status', 'cancelled');

              if (Array.isArray(queueData) && queueData.length > 0) {
                const userIds = queueData.map((q: any) => q.user_id).filter(Boolean);
                const userProfilesMap = new Map<string, any>();
                if (userIds.length > 0) {
                  try {
                    const { data: userProfiles } = await supabase
                      .from('users')
                      .select('id, full_name, nickname, avatar_url')
                      .in('id', userIds);
                    if (Array.isArray(userProfiles)) {
                      userProfiles.forEach((up: any) => userProfilesMap.set(up.id, up));
                    }
                  } catch {}
                }

                queueMembers = queueData.map((q: any) => {
                  const prof = q.user_id ? userProfilesMap.get(q.user_id) : null;
                  return {
                    id: q.user_id,
                    name: prof?.full_name || prof?.nickname || (q.partner_names && q.partner_names[0]) || 'Player',
                    avatar: (prof?.avatar_url as any) || 'alex',
                  };
                });
              }
            } catch {}

            // Try session_participants if queues returned empty
            if (queueMembers.length === 0) {
              try {
                const { data: partData } = await supabase
                  .from('session_participants')
                  .select('*')
                  .eq('session_id', dbSession.id);

                if (Array.isArray(partData) && partData.length > 0) {
                  queueMembers = partData.map((p: any) => ({
                    id: p.user_id,
                    name: p.user_name || p.name || 'Player',
                    avatar: p.user_avatar || p.avatar || 'alex',
                  }));
                }
              } catch {}
            }

            // Try game_rosters if still empty
            if (queueMembers.length === 0) {
              try {
                const { data: rosterData } = await supabase
                  .from('game_rosters')
                  .select('*')
                  .eq('session_id', dbSession.id);

                if (Array.isArray(rosterData) && rosterData.length > 0) {
                  queueMembers = rosterData.map((r: any) => ({
                    id: r.user_id,
                    name: r.user_name || r.name || 'Player',
                    avatar: r.user_avatar || r.avatar || 'alex',
                  }));
                }
              } catch {}
            }

            const currentProfile = userProfileRef.current;
            const isUserHost = Boolean(
              (currentProfile.id && dbSession.host_id === currentProfile.id) ||
              (currentProfile.name && dbSession.host_id === currentProfile.name)
            );
            const resolvedHostName = isUserHost
              ? currentProfile.name
              : (hostUser?.full_name || hostUser?.nickname || 'Match Organizer');
            const resolvedHostAvatar = (hostUser?.avatar_url as any) || currentProfile.avatarId || 'alex';

            setGames((prev) =>
              prev.map((g) => {
                const isMatch =
                  g.id === dbSession.id ||
                  g.sessionId === dbSession.id ||
                  (dbSession.invite_code && g.inviteCode && g.inviteCode.toUpperCase() === dbSession.invite_code.toUpperCase());
                if (!isMatch) return g;

                const membersMap = new Map<string, { id?: string; name: string; avatar: any }>();
                queueMembers.forEach((m: any) => {
                  const key = m.id || m.name;
                  if (!membersMap.has(key)) membersMap.set(key, m);
                });
                const allMembers = Array.from(membersMap.values());
                const spotsJoined = allMembers.length;
                const resolvedCap =
                  dbSession.max_players === null || dbSession.max_players === undefined
                    ? g.spotsTotal
                    : Number(dbSession.max_players);
                const resolvedStatus =
                  dbSession.status === 'full' || (resolvedCap !== null && spotsJoined >= resolvedCap)
                    ? 'full'
                    : dbSession.status === 'active'
                    ? 'upcoming'
                    : (dbSession.status as CommunityGame['status']) || g.status;

                const locTagMatch = dbSession.description?.match(/\[(?:LOCATION|LOC):(.*?)\]/i);
                const taggedLoc = locTagMatch ? locTagMatch[1].trim() : '';
                const isInvalid = (val?: string | null) =>
                  !val || val.includes('Upper Deck') || val.includes('Pasig') || val.includes('Ortigas') || val === 'Community / Open Court' || val === 'Naga Sports Venue';
                const vName = !isInvalid(venueData?.name) ? venueData!.name : '';
                const cleanDetails = !isInvalid(dbSession.location_details) ? dbSession.location_details : '';
                const cleanTagged = !isInvalid(taggedLoc) ? taggedLoc : '';
                const cleanExisting = !isInvalid(g.locationName) ? g.locationName : '';
                const resolvedLocation = cleanExisting || cleanDetails || cleanTagged || vName || 'Metro Naga Sports Complex';

                const cleanSessionNotes = (dbSession.description || '')
                  .replace(/\[INVITE:.*?\]/gi, '')
                  .replace(/\[HOST:.*?\]/gi, '')
                  .replace(/\[LOCATION:.*?\]/gi, '')
                  .replace(/\[LOC:.*?\]/gi, '')
                  .replace(/\[COORDS:.*?\]/gi, '')
                  .trim();

                return {
                  ...g,
                  notes: cleanSessionNotes || g.notes,
                  locationName: resolvedLocation,
                  locationDetails: cleanDetails || cleanTagged || resolvedLocation,
                  hostName: resolvedHostName,
                  hostAvatar: resolvedHostAvatar,
                  hostId: dbSession.host_id || g.hostId,
                  spotsTotal: resolvedCap,
                  spotsJoined,
                  status: resolvedStatus,
                  members: allMembers,
                };
              })
            );
          }
        } catch {}
      }
    },
    []
  );

  useEffect(() => {
    const supabase = getSupabaseClient();
    let channel: any = null;

    const handleRemoteGameDeleted = (targetId: string) => {
      if (!targetId) return;
      markGameDeleted(targetId, undefined, targetId);
      markSessionDeleted(targetId);
      setGames((prev) => prev.filter((g) => g.id !== targetId && g.sessionId !== targetId));
      if (typeof window !== 'undefined') {
        try {
          const raw = localStorage.getItem('sportsync_joined_games');
          if (raw) {
            const list = JSON.parse(raw);
            if (Array.isArray(list)) {
              localStorage.setItem('sportsync_joined_games', JSON.stringify(list.filter((id) => id !== targetId)));
            }
          }
        } catch {}
        try {
          const rawGames = localStorage.getItem('sportsync_community_games');
          if (rawGames) {
            const list = JSON.parse(rawGames);
            if (Array.isArray(list)) {
              localStorage.setItem('sportsync_community_games', JSON.stringify(list.filter((g: any) => g.id !== targetId && g.sessionId !== targetId)));
            }
          }
        } catch {}
        try {
          const rawSessions = localStorage.getItem('sportsync_user_sessions');
          if (rawSessions) {
            const list = JSON.parse(rawSessions);
            if (Array.isArray(list)) {
              localStorage.setItem('sportsync_user_sessions', JSON.stringify(list.filter((s: any) => s.id !== targetId)));
            }
          }
        } catch {}
        try {
          const rawBookings = localStorage.getItem('sportsync_my_bookings');
          if (rawBookings) {
            const list = JSON.parse(rawBookings);
            if (Array.isArray(list)) {
              const updated = list.filter((b: any) => b.gameId !== targetId && b.sessionId !== targetId);
              localStorage.setItem('sportsync_my_bookings', JSON.stringify(updated));
            }
          }
        } catch {}
        window.dispatchEvent(new CustomEvent('sportsync:game-deleted', { detail: { gameId: targetId, sessionId: targetId } }));
      }
      try { store.refreshSessions?.(); } catch {}
    };

    if (supabase && isSupabaseConfigured) {
      try {
        channel = supabase
          .channel('sportsync-live-match-rosters')
          .on(
            'broadcast',
            { event: 'game_deleted' },
            (payload: any) => {
              const deletedId =
                payload?.payload?.gameId ||
                payload?.payload?.sessionId ||
                payload?.gameId ||
                payload?.sessionId;
              if (deletedId) {
                handleRemoteGameDeleted(deletedId);
              }
            }
          )
          .on(
            'broadcast',
            { event: 'game_created' },
            (payload: any) => {
              const incoming = payload?.payload?.game as CommunityGame | undefined;
              if (!incoming || !incoming.id || isMockGame(incoming) || isGameExpired(incoming)) return;
              const { ids: deletedIds } = getDeletedGameTombstones();
              if (deletedIds.has(incoming.id) || (incoming.sessionId && deletedIds.has(incoming.sessionId))) return;
              setGames((prev) => {
                if (
                  prev.some(
                    (g) =>
                      g.id === incoming.id ||
                      (incoming.sessionId && (g.sessionId === incoming.sessionId || g.id === incoming.sessionId))
                  )
                ) {
                  return prev;
                }
                return [incoming, ...prev];
              });
              try { store.refreshSessions?.(); } catch {}
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'queues' },
            (payload: any) => {
              const sId = payload?.new?.session_id || payload?.old?.session_id;
              if (sId) {
                syncSessionRoster(sId, true);
              }
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'sessions' },
            (payload: any) => {
              const isDelete = payload?.eventType === 'DELETE' || payload?.new?.status === 'cancelled';
              const sId = payload?.old?.id || payload?.new?.id;
              if (isDelete && sId) {
                handleRemoteGameDeleted(sId);
              } else if (sId) {
                if (payload?.new) {
                  const newRow = payload.new;
                  const newStatus: CommunityGame['status'] =
                    newRow.status === 'full' ||
                    (newRow.max_players !== null &&
                      newRow.max_players !== undefined &&
                      typeof newRow.current_players_count === 'number' &&
                      newRow.current_players_count >= Number(newRow.max_players))
                      ? 'full'
                      : newRow.status === 'active'
                      ? 'upcoming'
                      : newRow.status || 'upcoming';

                  setGames((prev) =>
                    prev.map((g) => {
                      if (g.id !== sId && g.sessionId !== sId) return g;
                      return {
                        ...g,
                        status: newStatus,
                        spotsTotal:
                          newRow.max_players !== undefined
                            ? newRow.max_players === null
                              ? null
                              : Number(newRow.max_players)
                            : g.spotsTotal,
                        spotsJoined:
                          typeof newRow.current_players_count === 'number'
                            ? newRow.current_players_count
                            : g.spotsJoined,
                      };
                    })
                  );
                }
                try { store.refreshSessions?.(); } catch {}
                syncSessionRoster(sId, true);
                // Also fetch /api/games to seamlessly pull new or updated sessions
                fetch('/api/games')
                  .then((res) => res.json())
                  .then((data) => {
                    if (Array.isArray(data.games)) {
                      setGames((prev) => {
                        const existingMap = new Map(prev.map((g) => [g.id, g]));
                        let changed = false;
                        data.games.forEach((incoming: CommunityGame) => {
                          if (!incoming || !incoming.id || isMockGame(incoming) || isGameExpired(incoming)) return;
                          const prevMatch = existingMap.get(incoming.id) || (incoming.sessionId ? existingMap.get(incoming.sessionId) : undefined);
                          if (!prevMatch) {
                            existingMap.set(incoming.id, incoming);
                            changed = true;
                          } else if (
                            prevMatch.status !== incoming.status ||
                            prevMatch.spotsJoined !== incoming.spotsJoined ||
                            prevMatch.spotsTotal !== incoming.spotsTotal
                          ) {
                            existingMap.set(prevMatch.id, { ...prevMatch, ...incoming, id: prevMatch.id });
                            changed = true;
                          }
                        });
                        return changed ? Array.from(existingMap.values()) : prev;
                      });
                    }
                  })
                  .catch(() => {});
              }
            }
          )
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'session_participants' },
            (payload: any) => {
              const sId = payload?.new?.session_id || payload?.old?.session_id;
              if (sId) syncSessionRoster(sId, true);
            }
          )
          .subscribe();
      } catch {}
    }

    // Cross-tab & Cross-window synchronization
    let broadcastChannel: BroadcastChannel | null = null;
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        broadcastChannel = new BroadcastChannel('sportsync_games_sync');
        broadcastChannel.onmessage = (event) => {
          const { type, game, gameId, sessionId } = event.data || {};
          if (type === 'GAME_CREATED' && game) {
            setGames((prev) => {
              if (prev.some((g) => g.id === game.id || (game.sessionId && g.sessionId === game.sessionId))) {
                return prev.map((g) => (g.id === game.id || (game.sessionId && g.sessionId === game.sessionId) ? { ...g, ...game } : g));
              }
              return [game, ...prev];
            });
            try { store.refreshSessions?.(); } catch {}
          } else if (type === 'ROSTER_UPDATED' && game) {
            setGames((prev) =>
              prev.map((g) => (g.id === game.id || (game.sessionId && g.sessionId === game.sessionId) ? { ...g, ...game } : g))
            );
          } else if (type === 'GAME_DELETED') {
            const targetId = gameId || sessionId;
            if (targetId) {
              handleRemoteGameDeleted(targetId);
            }
          }
        };
      } catch {}
    }

    // Background auto-sync across different accounts and browsers (every 10s + on focus)
    // Treats GET /api/games server data as the single source of truth.
    const syncAllActiveGames = async () => {
      try {
        const res = await fetch('/api/games', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data?.success && Array.isArray(data.games)) {
            const { ids: deletedIds } = getDeletedGameTombstones();
            setGames((prev) => {
              const incomingMap = new Map<string, CommunityGame>();
              const isInvalidLoc = (val?: string | null) =>
                !val ||
                val.includes('Upper Deck') ||
                val.includes('Pasig') ||
                val.includes('Ortigas') ||
                val === 'Community / Open Court' ||
                val === 'Naga Sports Venue';

              data.games.forEach((incoming: CommunityGame) => {
                if (!incoming || !incoming.id || isMockGame(incoming) || isGameExpired(incoming)) return;
                if (deletedIds.has(incoming.id) || (incoming.sessionId && deletedIds.has(incoming.sessionId))) return;

                const cleanIncomingLoc = !isInvalidLoc(incoming.locationName) ? incoming.locationName : '';
                const cleanIncomingDetails = !isInvalidLoc(incoming.locationDetails) ? incoming.locationDetails : '';
                const resolvedLoc = cleanIncomingLoc || cleanIncomingDetails || 'Metro Naga Sports Complex';

                const sanitized: CommunityGame = {
                  ...incoming,
                  locationName: resolvedLoc,
                  locationDetails: cleanIncomingDetails || cleanIncomingLoc || resolvedLoc,
                };

                incomingMap.set(incoming.id, sanitized);
                if (incoming.sessionId) incomingMap.set(incoming.sessionId, sanitized);
              });

              const seenIds = new Set<string>();
              const updatedPrev: CommunityGame[] = [];

              prev.forEach((existing) => {
                if (!existing || !existing.id || isMockGame(existing) || isGameExpired(existing)) return;
                if (deletedIds.has(existing.id) || (existing.sessionId && deletedIds.has(existing.sessionId))) return;
                if (seenIds.has(existing.id)) return;
                seenIds.add(existing.id);
                if (existing.sessionId) seenIds.add(existing.sessionId);

                const serverMatch = incomingMap.get(existing.id) || (existing.sessionId ? incomingMap.get(existing.sessionId) : undefined);
                if (serverMatch) {
                  const cleanExistingLoc = !isInvalidLoc(existing.locationName) ? existing.locationName : '';
                  const cleanServerLoc = !isInvalidLoc(serverMatch.locationName) ? serverMatch.locationName : '';
                  const cleanServerDetails = !isInvalidLoc(serverMatch.locationDetails) ? serverMatch.locationDetails : '';
                  const finalLoc = cleanServerLoc || cleanExistingLoc || cleanServerDetails || 'Metro Naga Sports Complex';

                  updatedPrev.push({
                    ...existing,
                    ...serverMatch,
                    id: existing.id,
                    sessionId: existing.sessionId || serverMatch.sessionId || existing.id,
                    locationName: finalLoc,
                    locationDetails: cleanServerDetails || cleanExistingLoc || finalLoc,
                    spotsJoined: serverMatch.spotsJoined,
                    members: Array.isArray(serverMatch.members) ? serverMatch.members : existing.members,
                    coordinates: serverMatch.coordinates || existing.coordinates,
                    invitedPlayers: serverMatch.invitedPlayers || existing.invitedPlayers,
                  });
                } else {
                  const nowTs = Date.now();
                  const createdAt =
                    recentlyCreatedGameIdsRef.current.get(existing.id) ||
                    (existing.sessionId ? recentlyCreatedGameIdsRef.current.get(existing.sessionId) : undefined);
                  const isWithinGraceWindow = Boolean(createdAt && nowTs - createdAt < 60000);
                  if (data.offline || isWithinGraceWindow) {
                    const cleanExistingLoc = !isInvalidLoc(existing.locationName) ? existing.locationName : '';
                    const cleanExistingDetails = !isInvalidLoc(existing.locationDetails) ? existing.locationDetails : '';
                    const finalLoc = cleanExistingLoc || cleanExistingDetails || 'Metro Naga Sports Complex';
                    updatedPrev.push({
                      ...existing,
                      locationName: finalLoc,
                      locationDetails: cleanExistingDetails || cleanExistingLoc || finalLoc,
                    });
                  } else {
                    // Deleted or cancelled from server: permanently register tombstones so store.sessions never resurrects it
                    markGameDeleted(existing.id, undefined, existing.sessionId);
                    if (existing.sessionId) markSessionDeleted(existing.sessionId);
                    markSessionDeleted(existing.id);
                  }
                }
              });

              // Prepend any server games that were not yet in prev
              const newIncoming: CommunityGame[] = [];
              data.games.forEach((incoming: CommunityGame) => {
                if (!incoming || !incoming.id || isMockGame(incoming) || isGameExpired(incoming)) return;
                if (deletedIds.has(incoming.id) || (incoming.sessionId && deletedIds.has(incoming.sessionId))) return;
                if (seenIds.has(incoming.id) || (incoming.sessionId && seenIds.has(incoming.sessionId))) return;
                seenIds.add(incoming.id);
                if (incoming.sessionId) seenIds.add(incoming.sessionId);

                const cleanIncomingLoc = !isInvalidLoc(incoming.locationName) ? incoming.locationName : '';
                const cleanIncomingDetails = !isInvalidLoc(incoming.locationDetails) ? incoming.locationDetails : '';
                const resolvedLoc = cleanIncomingLoc || cleanIncomingDetails || 'Metro Naga Sports Complex';

                newIncoming.push({
                  ...incoming,
                  locationName: resolvedLoc,
                  locationDetails: cleanIncomingDetails || cleanIncomingLoc || resolvedLoc,
                });
              });

              const nextList = newIncoming.length > 0 ? [...newIncoming, ...updatedPrev] : updatedPrev;

              // Structural equality check: if nothing changed, bail out and return prev to halt render cascade
              if (nextList.length === prev.length) {
                const isSame = nextList.every((nextG, idx) => {
                  const prevG = prev[idx];
                  if (!prevG || prevG.id !== nextG.id) return false;
                  if (prevG.title !== nextG.title) return false;
                  if (prevG.date !== nextG.date || prevG.time !== nextG.time) return false;
                  if (prevG.locationName !== nextG.locationName) return false;
                  if (prevG.locationDetails !== nextG.locationDetails) return false;
                  if (prevG.spotsTotal !== nextG.spotsTotal || prevG.spotsJoined !== nextG.spotsJoined) return false;
                  if (prevG.status !== nextG.status) return false;
                  if (prevG.pricePerPlayer !== nextG.pricePerPlayer) return false;
                  if (prevG.notes !== nextG.notes) return false;
                  if (prevG.venueSummary?.coverPhoto !== nextG.venueSummary?.coverPhoto) return false;
                  if ((prevG.venueSummary?.photos?.length || 0) !== (nextG.venueSummary?.photos?.length || 0)) return false;
                  if (prevG.venueSummary?.description !== nextG.venueSummary?.description) return false;
                  const pMem = prevG.members || [];
                  const nMem = nextG.members || [];
                  if (pMem.length !== nMem.length) return false;
                  return pMem.every((pm, mIdx) => {
                    const nm = nMem[mIdx];
                    return nm && (pm.id || pm.name) === (nm.id || nm.name);
                  });
                });
                if (isSame) return prev;
              }

              return nextList;
            });
          }
        }
      } catch {}
    };

    // Initial sync
    syncAllActiveGames();

    // Auto-polling interval
    const pollInterval = setInterval(syncAllActiveGames, 10000);

    const handleWindowFocus = () => {
      syncAllActiveGames();
      try { store.refreshSessions?.(); } catch {}
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'sportsync_community_games' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) {
            setGames(parsed);
          }
        } catch {}
      }
    };

    const handleCustomGameAdded = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.game) {
        setGames((prev) => {
          if (prev.some((g) => g.id === detail.game.id || (detail.game.sessionId && g.sessionId === detail.game.sessionId))) {
            return prev.map((g) => (g.id === detail.game.id ? { ...g, ...detail.game } : g));
          }
          return [detail.game, ...prev];
        });
      }
    };

    const handleCustomRoster = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.game) {
        setGames((prev) =>
          prev.map((g) => {
            if (
              g.id === detail.game.id ||
              (detail.game.sessionId && (g.sessionId === detail.game.sessionId || g.id === detail.game.sessionId)) ||
              (detail.game.inviteCode && g.inviteCode && g.inviteCode.toUpperCase() === detail.game.inviteCode.toUpperCase())
            ) {
              return detail.game;
            }
            return g;
          })
        );
      }
    };

    const handleGameDeleted = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const dId = detail?.gameId || detail?.sessionId;
      if (dId) {
        setGames((prev) =>
          prev.filter((g) => g.id !== dId && g.sessionId !== dId)
        );
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', handleStorage);
      window.addEventListener('focus', handleWindowFocus);
      window.addEventListener('sportsync:game-added', handleCustomGameAdded);
      window.addEventListener('sportsync:roster-updated', handleCustomRoster);
      window.addEventListener('sportsync:game-deleted', handleGameDeleted);
    }

    return () => {
      clearInterval(pollInterval);
      if (channel && supabase) {
        try {
          supabase.removeChannel(channel);
        } catch {}
      }
      if (broadcastChannel) {
        try {
          broadcastChannel.close();
        } catch {}
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', handleStorage);
        window.removeEventListener('focus', handleWindowFocus);
        window.removeEventListener('sportsync:game-added', handleCustomGameAdded);
        window.removeEventListener('sportsync:roster-updated', handleCustomRoster);
        window.removeEventListener('sportsync:game-deleted', handleGameDeleted);
      }
    };
  }, [syncSessionRoster]);

  // 3. Dynamic Bookings (hydrated from store.bookings / GET /api/bookings + Realtime)
  const [bookings, setBookings] = useState<SportSyncBookingItem[]>([]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('sportsync_my_bookings');
      localStorage.removeItem('sideline_my_bookings');
    }
  }, []);

  useEffect(() => {
    const mapDbBookings = () => {
      const uid = store.currentUser.id || userProfile.id;
      const filtered = (store.bookings || []).filter((b) => !uid || b.user_id === uid);
      const mapped: SportSyncBookingItem[] = filtered.map((b) => {
        const formatSlotTime = (isoOrTime: string) => {
          if (!isoOrTime) return '';
          if (isoOrTime.includes('T')) {
            const d = new Date(isoOrTime);
            if (!isNaN(d.getTime())) {
              return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
            }
          }
          return isoOrTime.substring(0, 5);
        };
        const startStr = formatSlotTime(b.start_time);
        const endStr = formatSlotTime(b.end_time);
        const declineMatch = b.notes ? b.notes.match(/Declined:\s*(.+)$/i) : null;
        return {
          id: b.id,
          bookingReference: b.booking_reference,
          venue: (b.venue as any) || { id: b.venue_id, name: 'Sports Venue', address: b.venue_id },
          court: b.court?.name || 'Court 1',
          date: b.booking_date,
          time: endStr ? `${startStr} - ${endStr}` : startStr,
          price: Math.round((b.total_amount_cents || 0) / 100),
          status: b.status,
          notes: b.notes,
          rejectionReason: declineMatch ? declineMatch[1].trim() : undefined,
          createdAt: b.created_at,
        };
      });
      setBookings(mapped);
    };

    mapDbBookings();
  }, [store.bookings, store.currentUser.id, userProfile.id]);

  useEffect(() => {
    if (!userProfile.id || userProfile.isGuest) return;
    store.refreshBookings?.();

    const supabase = getSupabaseClient();
    if (!supabase || !isSupabaseConfigured) return;

    const channel = supabase
      .channel(`bookings-sync-${userProfile.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'bookings',
          filter: `user_id=eq.${userProfile.id}`,
        },
        () => {
          store.refreshBookings?.();
        }
      )
      .subscribe();

    return () => {
      try {
        supabase.removeChannel(channel);
      } catch {}
    };
  }, [userProfile.id, userProfile.isGuest]);

  // 4. Dynamic Badges
  const [badges, setBadges] = useState<BadgeItem[]>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('sportsync_user_badges') || localStorage.getItem('sideline_user_badges');
      if (saved) {
        try {
          return JSON.parse(saved);
        } catch {
          // ignore
        }
      }
    }
    return DEFAULT_BADGES;
  });

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('sportsync_user_badges', JSON.stringify(badges));
    }
  }, [badges]);

  // 5. Dynamic Match Polls
  const [matchPolls, setMatchPolls] = useState<Record<string, Match['prediction']>>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('sportsync_match_polls') || localStorage.getItem('sideline_match_polls');
      if (saved) {
        try {
          return JSON.parse(saved);
        } catch {
          // ignore
        }
      }
    }
    return {};
  });

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('sportsync_match_polls', JSON.stringify(matchPolls));
    }
  }, [matchPolls]);

  // 6. User Wagers
  const [wagers, setWagers] = useState<UserPredictionWager[]>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('sportsync_user_wagers') || localStorage.getItem('sideline_user_wagers');
      if (saved) {
        try {
          return JSON.parse(saved);
        } catch {
          // ignore
        }
      }
    }
    return [];
  });

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('sportsync_user_wagers', JSON.stringify(wagers));
    }
  }, [wagers]);

  // 7. Dynamic Venues
  const [favoriteVenueIds, setFavoriteVenueIds] = useState<string[]>([]);

  const venues = useMemo<Venue[]>(() => {
    const mapDbSportToUi = (s?: string): SportType => {
      if (!s) return 'Pickleball';
      const lower = s.toLowerCase();
      if (lower.includes('badminton')) return 'Badminton';
      if (lower.includes('pickle')) return 'Pickleball';
      if (lower.includes('basket')) return 'Basketball';
      if (lower.includes('foot') || lower.includes('futsal')) return 'Football';
      if (lower.includes('tennis')) return 'Tennis';
      if (lower.includes('volley')) return 'Volleyball';
      if (lower.includes('dart')) return 'Darts';
      if (lower.includes('billiard') || lower.includes('pool')) return 'Billiards';
      return 'Pickleball';
    };

    const sourceVenues = (store.venues || []).filter((v: any) => {
      const c = (v.city || '').toLowerCase();
      const a = (v.address || '').toLowerCase();
      const n = (v.name || '').toLowerCase();
      return c.includes('naga') || a.includes('naga') || a.includes('camarines') || n.includes('naga');
    });

    const adaptedDbVenues: Venue[] = sourceVenues.map((dbV) => {
      const primaryCourt = dbV.courts?.[0];
      const primarySport = mapDbSportToUi(dbV.featured_sports?.[0] || primaryCourt?.sport);
      const minCourtPrice = dbV.courts && dbV.courts.length > 0
        ? Math.min(...dbV.courts.map((c: any) => c.hourly_rate_cents || 45000))
        : 45000;
      const calculatedPrice = primaryCourt?.hourly_rate_cents
        ? Math.round(primaryCourt.hourly_rate_cents / 100)
        : Math.round(minCourtPrice / 100);
      const opHoursStr =
        dbV.operating_hours && typeof dbV.operating_hours === 'object'
          ? Object.values(dbV.operating_hours).join(' • ')
          : '06:00 AM - 11:00 PM';

      const allSportsForVenue = (dbV.featured_sports && dbV.featured_sports.length > 0
        ? dbV.featured_sports.map((s: string) => mapDbSportToUi(s))
        : [primarySport]
      ) as string[];

      // If courts specify other sports, include them so players can find courts by sport
      if (dbV.courts && dbV.courts.length > 0) {
        dbV.courts.forEach((c: any) => {
          if (c.sport) {
            const mapped = mapDbSportToUi(c.sport);
            if (!allSportsForVenue.includes(mapped)) {
              allSportsForVenue.push(mapped);
            }
          }
        });
      }

      // Dynamic realistic distance in km within Naga City pilot market
      const vAddrLower = (dbV.address || '').toLowerCase();
      const vNameLower = (dbV.name || '').toLowerCase();

      let computedDistance = 1.2;
      if (vNameLower.includes('metro naga') || vAddrLower.includes('cbd')) {
        computedDistance = 1.1;
      } else if (vNameLower.includes('pacol') || vAddrLower.includes('pacol')) {
        computedDistance = 3.2;
      } else if (vAddrLower.includes('magsaysay') || vNameLower.includes('magsaysay')) {
        computedDistance = 0.8;
      } else {
        computedDistance = 1.4;
      }

      const normalizedPhotos = normalizeVenuePhotos({
        photos: dbV.photos,
        images: dbV.images,
      });
      const details = extractVenueDetails(dbV);

      const hasRealReviews =
        typeof dbV.rating === 'number' &&
        dbV.rating > 0 &&
        typeof dbV.review_count === 'number' &&
        dbV.review_count > 0;

      return {
        id: dbV.id,
        name: dbV.name,
        sport: primarySport,
        city: dbV.city || 'Naga City',
        address: dbV.address,
        description: details.description,
        surface: primaryCourt?.floor_type || 'Competition Surface',
        isIndoor: primaryCourt?.is_indoor ?? true,
        pricePerHour: calculatedPrice,
        rating: hasRealReviews ? dbV.rating! : 0,
        reviewCount: hasRealReviews ? dbV.review_count : 0,
        image: normalizedPhotos[0]?.url || '',
        images: normalizedPhotos.map((p) => p.url),
        photos: normalizedPhotos,
        rateInfo: details.rateInfo || undefined,
        courtRules: details.courtRules || undefined,
        distanceMiles: computedDistance,
        amenities: dbV.amenities || [],
        courtsCount: dbV.courts?.length || 0,
        availableSlots: ['08:00', '10:00', '14:00', '16:00', '18:00', '20:00'],
        isFavorite: favoriteVenueIds.includes(dbV.id),
        courts: dbV.courts || [],
        operatingHours: details.operatingHours || opHoursStr,
        phone: (dbV.payment_info as any)?.gcash_number || '',
        featuredSports: allSportsForVenue,
        isVerified: dbV.is_verified ?? true,
        latitude: dbV.latitude,
        longitude: dbV.longitude,
      };
    });

    return adaptedDbVenues;
  }, [store.venues, store.currentUser.city, favoriteVenueIds]);

  const toggleFavoriteVenue = useCallback((venueId: string) => {
    setFavoriteVenueIds((prev) =>
      prev.includes(venueId) ? prev.filter((id) => id !== venueId) : [...prev, venueId]
    );
  }, []);

  // 8. Celebration Modals State
  const [celebrationState, setCelebrationState] = useState<{
    type: 'level_up' | 'wager_won' | 'badge_claimed' | null;
    data: any;
  }>({
    type: null,
    data: null,
  });

  const closeCelebration = useCallback(() => {
    setCelebrationState({ type: null, data: null });
  }, []);

  // 9. Award Playmaker XP with Streak Multiplier & Level Progression
  const awardXp = useCallback(
    (
      amount: number,
      reason: string,
      options?: { applyStreakMultiplier?: boolean }
    ) => {
      const applyMultiplier = options?.applyStreakMultiplier ?? true;
      const multiplier = applyMultiplier ? (userProfile.streakMultiplier || 1.5) : 1;
      const bonusXp = Math.round(amount * (multiplier - 1));
      const totalEarned = amount + bonusXp;

      let leveledUp = false;
      let newLevel = userProfile.level;
      let newTitle = userProfile.levelTitle;
      const oldLevel = userProfile.level;

      setUserProfile((prev: SportSyncUserProfile & { streakWeeks?: number; streakMultiplier?: number; predictionsCount?: number; predictionsWon?: number }) => {
        let currentLevel = prev.level;
        let currentXp = prev.xp + totalEarned;
        let nextLevelCap = prev.xpNextLevel;

        while (currentXp >= nextLevelCap) {
          leveledUp = true;
          currentLevel += 1;
          currentXp -= nextLevelCap;
          nextLevelCap = Math.round(nextLevelCap * 1.25);
        }

        newLevel = currentLevel;
        newTitle = getLevelTitle(currentLevel);

        return {
          ...prev,
          level: currentLevel,
          levelTitle: newTitle,
          xp: currentXp,
          xpNextLevel: nextLevelCap,
        };
      });

      // Update badge milestones dynamically
      setBadges((prevBadges) =>
        prevBadges.map((b) => {
          if (b.id === 'century_club') {
            const nextProg = Math.min(b.maxProgress, userProfile.xp + totalEarned);
            const isUnlocked = nextProg >= b.maxProgress;
            return {
              ...b,
              progress: nextProg,
              unlocked: isUnlocked || b.unlocked,
            };
          }
          if (b.id === 'playmaker_elite') {
            const isUnlocked = newLevel >= b.maxProgress;
            return {
              ...b,
              progress: Math.min(b.maxProgress, newLevel),
              unlocked: isUnlocked || b.unlocked,
            };
          }
          return b;
        })
      );

      if (leveledUp) {
        setCelebrationState({
          type: 'level_up',
          data: {
            oldLevel,
            newLevel,
            newTitle,
            rewardReason: reason,
          },
        });

        addNotification({
          type: 'achievement',
          title: `Level Up! Reached Level ${newLevel}`,
          desc: `Congratulations! You unlocked the title "${newTitle}". Keep playing to climb the ranks!`,
          linkScreen: 'profile',
          recipientId: userProfile.id,
          recipientName: userProfile.name,
          meta: {
            event: 'level_up',
            newLevel,
            newTitle,
          },
        });
      }

      const message = leveledUp
        ? `🎉 LEVEL UP! You reached Level ${newLevel} (${newTitle})! (+${totalEarned} XP)`
        : applyMultiplier && bonusXp > 0
        ? `+${totalEarned} XP earned (${amount} base + ${bonusXp} 1.5x Streak Boost! 🔥)`
        : `+${totalEarned} Playmaker XP earned: ${reason}`;

      return {
        leveledUp,
        newLevel,
        oldLevel,
        newTitle,
        baseAmount: amount,
        multiplierBonus: bonusXp,
        totalEarned,
        message,
      };
    },
    [userProfile.streakMultiplier, userProfile.level, userProfile.levelTitle, userProfile.xp, userProfile.id, userProfile.name]
  );

  // 10. Place Prediction Vote / Wager
  const placePredictionWager = useCallback(
    (params: {
      matchId: string;
      matchTitle: string;
      pollQuestion: string;
      optionId: string;
      optionLabel: string;
      stakeXp: number;
      odds: number;
    }) => {
      const wagerId = generateUniqueGameId('wag');
      const potentialWinXp =
        params.stakeXp === 0
          ? 0
          : Math.round(params.stakeXp * params.odds * (userProfile.streakMultiplier || 1.5));

      if (params.stakeXp > 0) {
        if (userProfile.xp < params.stakeXp) {
          return {
            success: false,
            message: `Insufficient XP balance (${userProfile.xp} XP available, needed ${params.stakeXp} XP)`,
          };
        }
        setUserProfile((prev: SportSyncUserProfile & { streakWeeks?: number; streakMultiplier?: number; predictionsCount?: number; predictionsWon?: number }) => ({
          ...prev,
          xp: Math.max(0, prev.xp - params.stakeXp),
          predictionsCount: (prev.predictionsCount || 0) + 1,
        }));
      } else {
        awardXp(50, `voting on ${params.matchTitle} prediction`, { applyStreakMultiplier: true });
        setUserProfile((prev: SportSyncUserProfile & { streakWeeks?: number; streakMultiplier?: number; predictionsCount?: number; predictionsWon?: number }) => ({
          ...prev,
          predictionsCount: (prev.predictionsCount || 0) + 1,
        }));
      }

      const newWager: UserPredictionWager = {
        id: wagerId,
        matchId: params.matchId,
        matchTitle: params.matchTitle,
        pollQuestion: params.pollQuestion,
        optionId: params.optionId,
        optionLabel: params.optionLabel,
        stakeXp: params.stakeXp,
        odds: params.odds,
        potentialWinXp,
        status: 'active',
        placedAt: 'Just now',
      };

      setWagers((prev) => [newWager, ...prev]);

      setMatchPolls((prev) => {
        const currentPoll = prev[params.matchId];
        if (!currentPoll) return prev;

        const updatedOptions = currentPoll.options.map((opt) => {
          const isChosen = opt.id === params.optionId;
          const prevVotes = opt.votesCount || 100;
          const newVotes = prevVotes + (isChosen ? (params.stakeXp > 0 ? 15 : 5) : 2);
          return {
            ...opt,
            votesCount: newVotes,
          };
        });

        const totalVotes = updatedOptions.reduce((acc, o) => acc + (o.votesCount || 0), 0);
        const optionsWithPercentage = updatedOptions.map((opt) => ({
          ...opt,
          percentage: Math.round(((opt.votesCount || 0) / totalVotes) * 100),
        }));

        return {
          ...prev,
          [params.matchId]: {
            ...currentPoll,
            options: optionsWithPercentage,
          },
        };
      });

      setBadges((prev) =>
        prev.map((b) => {
          if (b.id === 'oracle_vision') {
            const nextProg = Math.min(b.maxProgress, b.progress + 1);
            return {
              ...b,
              progress: nextProg,
              unlocked: nextProg >= b.maxProgress ? true : b.unlocked,
            };
          }
          if (b.id === 'tactical_gambit' && params.stakeXp >= 100) {
            return {
              ...b,
              progress: 1,
              unlocked: true,
            };
          }
          return b;
        })
      );

      return {
        success: true,
        wager: newWager,
        message:
          params.stakeXp === 0
            ? `Vote locked in! +75 Playmaker XP awarded to your balance! 🔮`
            : `Wager placed! Staked ${params.stakeXp} XP @ ${params.odds}x. Potential Payout: +${potentialWinXp} XP 🎯`,
      };
    },
    [userProfile.xp, userProfile.streakMultiplier, awardXp]
  );

  // 11. Resolve Match Prediction Poll & Settle Wagers
  const resolveMatchPoll = useCallback(
    (matchId: string, winningOptionId: string) => {
      const wonWagers: UserPredictionWager[] = [];
      let totalPayout = 0;

      setMatchPolls((prev) => {
        const currentPoll = prev[matchId];
        if (!currentPoll) return prev;
        return {
          ...prev,
          [matchId]: {
            ...currentPoll,
            status: 'settled',
            settledOptionId: winningOptionId,
          },
        };
      });

      setWagers((prev) =>
        prev.map((w) => {
          if (w.matchId === matchId && w.status === 'active') {
            const isWinner = w.optionId === winningOptionId;
            if (isWinner) {
              const payout = w.stakeXp > 0 ? w.potentialWinXp : 120;
              totalPayout += payout;
              const wonWager: UserPredictionWager = {
                ...w,
                status: 'won',
                payoutXp: payout,
                resolvedAt: 'Just now',
              };
              wonWagers.push(wonWager);
              return wonWager;
            } else {
              return {
                ...w,
                status: 'lost',
                resolvedAt: 'Just now',
              };
            }
          }
          return w;
        })
      );

      if (wonWagers.length > 0) {
        awardXp(totalPayout, `winning live prediction wager on ${wonWagers[0].optionLabel}`, {
          applyStreakMultiplier: false,
        });
        setUserProfile((prev: SportSyncUserProfile & { streakWeeks?: number; streakMultiplier?: number; predictionsCount?: number; predictionsWon?: number }) => ({
          ...prev,
          predictionsWon: (prev.predictionsWon || 0) + 1,
        }));
        setCelebrationState({
          type: 'wager_won',
          data: {
            matchTitle: wonWagers[0].matchTitle,
            optionLabel: wonWagers[0].optionLabel,
            payoutXp: totalPayout,
            stakeXp: wonWagers[0].stakeXp,
          },
        });

        addNotification({
          type: 'wager',
          title: 'Prediction Wager Won!',
          desc: `Your call on "${wonWagers[0].matchTitle}" paid out +${totalPayout} Playmaker XP!`,
          linkScreen: 'scores',
          recipientId: userProfile.id,
          recipientName: userProfile.name,
          meta: {
            event: 'wager_won',
            matchTitle: wonWagers[0].matchTitle,
            payoutXp: totalPayout,
          },
        });
        return {
          won: true,
          payoutXp: totalPayout,
          message: `🎯 PREDICTION WON! Payout of +${totalPayout} XP awarded to your balance!`,
        };
      } else {
        awardXp(20, `effort points for prediction participation`, { applyStreakMultiplier: false });
        return {
          won: false,
          payoutXp: 0,
          message: `Prediction resolved. Tough break on this call, but +20 XP effort points added!`,
        };
      }
    },
    [awardXp, userProfile.id, userProfile.name]
  );

  // 12. Claim Badge Reward
  const claimBadge = useCallback(
    (badgeId: string) => {
      let claimedItem: BadgeItem | null = null;

      setBadges((prev) =>
        prev.map((b) => {
          if (b.id === badgeId && b.unlocked && !b.claimed) {
            claimedItem = { ...b, claimed: true };
            return claimedItem;
          }
          return b;
        })
      );

      if (claimedItem) {
        const item = claimedItem as BadgeItem;
        const xpRes = awardXp(item.rewardXp, `unlocking badge: ${item.title}`, {
          applyStreakMultiplier: true,
        });
        setCelebrationState({
          type: 'badge_claimed',
          data: {
            badge: item,
            earnedXp: xpRes.totalEarned,
            multiplierBonus: xpRes.multiplierBonus,
          },
        });

        addNotification({
          type: 'achievement',
          title: `Achievement Claimed: ${item.title}`,
          desc: `You claimed "${item.title}" (+${xpRes.totalEarned} XP)!`,
          linkScreen: 'profile',
          recipientId: userProfile.id,
          recipientName: userProfile.name,
          meta: {
            event: 'badge_claimed',
            badgeId: item.id,
            badgeTitle: item.title,
          },
        });
        return {
          success: true,
          earnedXp: xpRes.totalEarned,
          message: `Badge claimed! +${xpRes.totalEarned} XP awarded! 🏆`,
        };
      }

      return { success: false, message: 'Badge already claimed or not unlocked yet' };
    },
    [awardXp, userProfile.id, userProfile.name]
  );

  // 13. Dynamic Leaderboard Players
  const leaderboardPlayers = useMemo(() => {
    const me = {
      rank: 4,
      name: `${userProfile.name} (You)`,
      username: userProfile.username,
      avatar: (userProfile.avatarId || 'alex') as AvatarId,
      xp: userProfile.xp + (userProfile.level - 18) * 2000,
      level: userProfile.level,
      isMe: true,
      color: '#C8FF2E',
    };

    const combined = [me].sort((a, b) => b.xp - a.xp);

    return combined.map((player, idx) => ({
      ...player,
      rank: idx + 1,
    }));
  }, [userProfile.name, userProfile.username, userProfile.avatarId, userProfile.xp, userProfile.level]);

  // 14. Create Community Game
  const createCommunityGame = useCallback(
    async (gameData: {
      sport: string;
      title: string;
      date: string;
      time?: string;
      endTime?: string | null;
      startsAt?: string;
      endsAt?: string | null;
      formattedDate?: string;
      locationName: string;
      locationDetails?: string;
      playersCount: number | null;
      skillLevel: 'Casual' | 'Competitive' | 'Beginner' | 'Intermediate';
      pricePerPlayer: number;
      notes?: string;
      coordinates?: [number, number];
      visibility?: 'Public' | 'Friends' | 'Invite';
      inviteCode?: string;
      invitedPlayers?: Array<{ id: string; name: string; avatarId?: AvatarId }>;
    }) => {
      const assignedId = generateUniqueGameId();
      const createdSessionId: string | undefined = undefined;

      const distanceStr = gameData.locationName.toLowerCase().includes('naga')
        ? 'Naga City • 0.5 km away'
        : '0.8 km away';

      let displayDate = gameData.date || 'Today';
      let displayTime = gameData.time || '18:00';
      if (displayDate.includes('(') && displayDate.includes(')')) {
        const match = displayDate.match(/^(.*?)\s*\((.*?)\)$/);
        if (match) {
          displayDate = match[1].trim();
          if (!gameData.time) displayTime = match[2].trim();
        }
      }

      const formatStr =
        getShortFormat(undefined, gameData.sport) ||
        (gameData.playersCount !== null && gameData.playersCount <= 4 ? '2v2 Doubles' : '5v5');
      const userAvatar = (userProfile.avatarId || 'alex') as AvatarId;
      const userName = userProfile.name || 'Player';

      const finalInviteCode = gameData.inviteCode || Math.random().toString(36).substring(2, 8).toUpperCase();

      const startIso = gameData.startsAt || toManilaIsoTimestamp(displayDate, displayTime);

      let newGame: CommunityGame = {
        id: assignedId,
        sessionId: createdSessionId,
        sport: (gameData.sport as any) || 'Badminton',
        title: gameData.title,
        format: formatStr as any,
        skillLevel: (gameData.skillLevel as any) || 'Casual',
        date: formatManilaDateLabel(displayDate),
        time: formatTimeRange12h(displayTime, gameData.endTime ?? gameData.endsAt ?? null),
        endTime: gameData.endTime ? formatTime12h(gameData.endTime) : gameData.endsAt ? formatTime12h(gameData.endsAt) : null,
        startsAt: startIso,
        endsAt: gameData.endsAt ?? null,
        locationName: gameData.locationName,
        locationDetails: gameData.locationDetails,
        distance: distanceStr,
        hostId: userProfile.id,
        hostName: userName,
        hostAvatar: userAvatar,
        spotsTotal: gameData.playersCount,
        spotsJoined: 1,
        pricePerPlayer: gameData.pricePerPlayer,
        notes: gameData.notes || 'Organized via SportSync Matchmaking',
        isPublic: gameData.visibility ? gameData.visibility !== 'Invite' : true,
        visibility: gameData.visibility || 'Public',
        inviteCode: finalInviteCode,
        invitedPlayers: gameData.invitedPlayers || [],
        members: [
          {
            id: userProfile.id || undefined,
            name: userName,
            avatar: userAvatar,
          },
        ],
        coordinates: gameData.coordinates,
      };

      const requestedVenueId = (gameData as any).venueId;
      const reqLower = typeof requestedVenueId === 'string' ? requestedVenueId.toLowerCase().replace(/_/g, '-') : '';
      const locLower = (gameData.locationName || '').trim().toLowerCase();

      const isUuid = (val?: string | null) =>
        Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim()));

      let matchedVenue = store.venues.find((v) => {
        if (!v) return false;
        const vSlug = ((v as any).slug || '').toLowerCase();
        const vName = (v.name || '').toLowerCase();
        const vId = (v.id || '').toLowerCase();

        if (requestedVenueId && (vId === requestedVenueId.toLowerCase() || vSlug === reqLower)) {
          return true;
        }

        if (reqLower && (vSlug.includes(reqLower) || reqLower.includes(vSlug))) {
          return true;
        }

        if (locLower && vName && (locLower.includes(vName) || vName.includes(locLower))) {
          return true;
        }

        return false;
      });

      if (!matchedVenue && (locLower || reqLower)) {
        matchedVenue = store.venues.find((v) => {
          const vName = (v.name || '').toLowerCase();
          const vSlug = ((v as any).slug || '').toLowerCase();
          const target = `${locLower} ${reqLower}`;

          if (target.includes('robredo') && (vName.includes('robredo') || vSlug.includes('robredo'))) return true;
          if ((target.includes('metro naga') || target.includes('pacol')) && (vName.includes('metro naga') || vSlug.includes('metro-naga'))) return true;
          if (target.includes('coliseum') && (vName.includes('coliseum') || vSlug.includes('coliseum'))) return true;
          return false;
        });
      }

      const guaranteedVenueId =
        (matchedVenue && isUuid(matchedVenue.id) ? matchedVenue.id : null) ||
        (isUuid(requestedVenueId) ? requestedVenueId : null) ||
        store.venues.find((v) => (v.city || '').toLowerCase().includes('naga'))?.id ||
        store.venues[0]?.id ||
        null;

      if (typeof window !== 'undefined') {
        const supabase = getSupabaseClient();
        let authToken: string | undefined;
        if (supabase && isSupabaseConfigured) {
          try {
            const { data } = await supabase.auth.getSession();
            authToken = data?.session?.access_token;
          } catch {}
        }

        const res = await fetch('/api/games', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({
            action: 'create_game',
            game: {
              ...newGame,
              date: displayDate,
              time: displayTime,
              endTime: gameData.endTime ?? null,
              startsAt: startIso,
              endsAt: gameData.endsAt ?? null,
              venueId: guaranteedVenueId,
            },
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success || !data?.game?.id) {
          if (data?.error && data.error.includes('Supabase is not configured')) {
            console.warn('[SportSyncBridge] Supabase not configured on server; saving game in local storage mode.');
          } else {
            const errMsg = data?.error || 'Failed to create game on server.';
            console.error('[SportSyncBridge] POST /api/games failed:', {
              status: res.status,
              error: data?.error,
              code: data?.code,
              details: data?.details,
            });
            throw new Error(errMsg);
          }
        } else {
          newGame = {
            ...newGame,
            ...data.game,
            id: data.session?.id || data.game.id,
            sessionId: data.session?.id || data.game.sessionId || data.game.id,
            hostId: data.game.hostId || userProfile.id,
            hostName: userName || data.game.hostName,
            hostAvatar: userAvatar || data.game.hostAvatar,
            inviteCode: data.game.inviteCode || finalInviteCode,
            visibility: gameData.visibility || newGame.visibility || 'Public',
            isPublic: (gameData.visibility || newGame.visibility) !== 'Invite',
            coordinates: gameData.coordinates,
            invitedPlayers: gameData.invitedPlayers || [],
          };
        }
      }

      try { store.refreshSessions?.(); } catch {}

      const createdTs = Date.now();
      if (newGame.id) recentlyCreatedGameIdsRef.current.set(newGame.id, createdTs);
      if (newGame.sessionId) recentlyCreatedGameIdsRef.current.set(newGame.sessionId, createdTs);

      if (typeof window !== 'undefined') {
        try {
          const rawDel = localStorage.getItem('sportsync_deleted_game_ids');
          if (rawDel) {
            const parsedDel = JSON.parse(rawDel);
            if (Array.isArray(parsedDel)) {
              const filteredDel = parsedDel.filter((item: any) => {
                const iId = typeof item === 'string' ? item : item?.id;
                const sId = typeof item === 'string' ? undefined : item?.sessionId;
                return iId !== newGame.id && (!newGame.sessionId || (iId !== newGame.sessionId && sId !== newGame.sessionId));
              });
              localStorage.setItem('sportsync_deleted_game_ids', JSON.stringify(filteredDel));
            }
          }
        } catch {}
      }

      setGames((prev) => {
        const filtered = prev
          .filter((g) => !isMockGame(g))
          .filter(
            (g) =>
              g.id !== newGame.id &&
              (!newGame.sessionId || g.sessionId !== newGame.sessionId)
          );
        return [newGame, ...filtered];
      });

      if (typeof window !== 'undefined') {
        try {
          const raw = localStorage.getItem('sportsync_community_games');
          const list = raw ? JSON.parse(raw) : [];
          const updated = [
            newGame,
            ...list.filter((g: any) => g.id !== newGame.id && (!newGame.sessionId || g.sessionId !== newGame.sessionId)),
          ];
          localStorage.setItem('sportsync_community_games', JSON.stringify(updated));
        } catch {}

        try {
          const bc = new BroadcastChannel('sportsync_games_sync');
          bc.postMessage({ type: 'GAME_CREATED', game: newGame });
          bc.close();
        } catch {}
        window.dispatchEvent(new CustomEvent('sportsync:game-added', { detail: { game: newGame } }));
      }

      if (typeof window !== 'undefined' && gameData.inviteCode) {
        try {
          const existing = localStorage.getItem('sportsync_unlocked_invites');
          const list = existing ? JSON.parse(existing) : [];
          if (!list.includes(gameData.inviteCode.toUpperCase())) {
            list.push(gameData.inviteCode.toUpperCase());
            localStorage.setItem('sportsync_unlocked_invites', JSON.stringify(list));
          }
        } catch {}
      }

      if (gameData.invitedPlayers && gameData.invitedPlayers.length > 0) {
        addNotification({
          id: `notif_invites_sent_${newGame.id}`,
          type: 'match',
          title: `Invitations Sent (${gameData.invitedPlayers.length})`,
          desc: `Invited ${gameData.invitedPlayers.map((p) => p.name).join(', ')} to your match: ${gameData.title}.`,
          linkScreen: 'social-home',
          recipientId: userProfile.id,
          recipientName: userProfile.name,
          meta: {
            event: 'invitations_sent',
            gameId: newGame.id,
            gameTitle: gameData.title,
          },
        });

        // Notify each invited player individually
        gameData.invitedPlayers.forEach((p) => {
          if (!p.name) return;
          addNotification({
            id: `notif_invite_${newGame.id}_${p.name.replace(/\s+/g, '_')}`,
            type: 'match',
            title: 'Match Invitation',
            desc: `${userProfile.name} invited you to join their game, ${gameData.title}.`,
            linkScreen: 'social-home',
            recipientId: p.id,
            recipientName: p.name,
            meta: {
              event: 'match_invitation',
              gameId: newGame.id,
              gameTitle: gameData.title,
              hostName: userProfile.name,
              hostId: userProfile.id,
            },
          });
        });
      }

      // Award host XP (+100 XP base × 1.5x = +150 XP)
      awardXp(100, 'hosting a new pickup match', { applyStreakMultiplier: true });

      // Unlock Squad Captain badge
      setBadges((prev) =>
        prev.map((b) => (b.id === 'squad_captain' ? { ...b, progress: 1, unlocked: true } : b))
      );

      // Real-time Notification strictly for the creating host
      if (userProfile.id && !userProfile.isGuest && userProfile.name !== 'Guest Player') {
        addNotification({
          id: `notif_hosted_${newGame.id}`,
          type: 'match',
          title: `Match Hosted: ${gameData.title}`,
          desc: `Your ${gameData.sport} game at ${gameData.locationName} is now live and accepting players.`,
          linkScreen: 'social-home',
          recipientId: userProfile.id,
          recipientName: userProfile.name,
          meta: {
            event: 'game_created',
            gameId: newGame.id,
            gameTitle: gameData.title,
            sport: gameData.sport,
            location: gameData.locationName,
          },
        });
      }

      return newGame;
    },
    [userProfile.id, userProfile.name, userProfile.avatarId, awardXp, store]
  );

  // 15. Check if current user is the host of a game
  const isGameHost = useCallback(
    (game?: CommunityGame | null): boolean => {
      if (!game) return false;
      const isGuest = userProfile.isGuest || !userProfile.id || userProfile.name === 'Guest Player';
      if (isGuest && !game.hostId) {
        return game.hostName === userProfile.name;
      }
      if (game.hostId && userProfile.id && game.hostId === userProfile.id) return true;
      if (
        userProfile.name &&
        game.hostName &&
        game.hostName.trim().toLowerCase() === userProfile.name.trim().toLowerCase()
      ) {
        return true;
      }
      if (
        userProfile.username &&
        game.hostName &&
        game.hostName.trim().toLowerCase() === userProfile.username.trim().toLowerCase()
      ) {
        return true;
      }
      return false;
    },
    [userProfile.id, userProfile.name, userProfile.username, userProfile.isGuest]
  );

  // 16. Update Hosted Community Game
  const updateCommunityGame = useCallback(
    async (
      gameId: string,
      updates: {
        title?: string;
        sport?: string;
        date?: string;
        time?: string;
        endTime?: string | null;
        startsAt?: string;
        endsAt?: string | null;
        locationName?: string;
        locationDetails?: string;
        skillLevel?: 'Beginner' | 'Casual' | 'Intermediate' | 'Competitive';
        spotsTotal?: number | null;
        pricePerPlayer?: number;
        notes?: string;
        coordinates?: [number, number];
        venueId?: string;
      }
    ): Promise<{ success: boolean; game?: CommunityGame; error?: string }> => {
      let targetGame = games.find((g) => g.id === gameId || (g.sessionId && g.sessionId === gameId));
      if (!targetGame && typeof window !== "undefined") {
        try {
          const stored = localStorage.getItem("sportsync_community_games");
          if (stored) {
            const list = JSON.parse(stored);
            targetGame = list.find((g: any) => g.id === gameId || (g.sessionId && g.sessionId === gameId));
          }
        } catch {}
      }
      if (!targetGame) {
        return { success: false, error: 'Game not found.' };
      }

      if (!isGameHost(targetGame)) {
        return { success: false, error: 'Unauthorized: You can only edit games you created.' };
      }

      const nextDateLabel = updates.date !== undefined ? formatManilaDateLabel(updates.date) : targetGame.date;
      const nextEndTime =
        updates.endTime !== undefined
          ? updates.endTime
            ? formatTime12h(updates.endTime)
            : null
          : targetGame.endTime ?? null;
      const nextTimeLabel =
        updates.time !== undefined || updates.endTime !== undefined || updates.endsAt !== undefined
          ? formatTimeRange12h(updates.time ?? targetGame.time, nextEndTime ?? updates.endsAt ?? null)
          : targetGame.time;

      const updatedGame: CommunityGame = {
        ...targetGame,
        title: updates.title !== undefined ? updates.title : targetGame.title,
        sport: updates.sport !== undefined ? (updates.sport as any) : targetGame.sport,
        date: nextDateLabel,
        time: nextTimeLabel,
        endTime: nextEndTime,
        startsAt: updates.startsAt !== undefined ? updates.startsAt : targetGame.startsAt,
        endsAt: updates.endsAt !== undefined ? updates.endsAt : targetGame.endsAt,
        locationName: updates.locationName !== undefined ? updates.locationName : targetGame.locationName,
        locationDetails: updates.locationDetails !== undefined ? updates.locationDetails : targetGame.locationDetails,
        skillLevel: updates.skillLevel !== undefined ? updates.skillLevel : targetGame.skillLevel,
        spotsTotal: updates.spotsTotal !== undefined ? updates.spotsTotal : targetGame.spotsTotal,
        pricePerPlayer: updates.pricePerPlayer !== undefined ? updates.pricePerPlayer : targetGame.pricePerPlayer,
        notes: updates.notes !== undefined ? updates.notes : targetGame.notes,
        coordinates: updates.coordinates !== undefined ? updates.coordinates : targetGame.coordinates,
        venueId: updates.venueId !== undefined ? (updates.venueId || undefined) : targetGame.venueId,
        venueSummary: (() => {
          if (updates.venueId === undefined) return targetGame.venueSummary;
          if (!updates.venueId) return undefined;
          const matchedVenue = store.venues.find(
            (v) => v.id === updates.venueId || (v as any).slug === updates.venueId
          );
          return matchedVenue
            ? buildVenueSummaryFromDb(matchedVenue, matchedVenue.photos)
            : targetGame.venueSummary;
        })(),
        distance:
          updates.locationName && updates.locationName.toLowerCase().includes('naga')
            ? 'Naga City • 0.5 km away'
            : targetGame.distance,
      };

      if (updates.spotsTotal !== undefined) {
        updatedGame.format = updates.spotsTotal !== null && updates.spotsTotal <= 4 ? '2v2 Doubles' : '5v5';
        if (updatedGame.spotsTotal !== null && updatedGame.spotsJoined > updatedGame.spotsTotal) {
          updatedGame.spotsJoined = updatedGame.spotsTotal;
        }
      }

      setGames((prev) => {
        const matchIdx = prev.findIndex((g) => g.id === gameId || (updatedGame.sessionId && g.sessionId === updatedGame.sessionId));
        if (matchIdx >= 0) {
          const next = [...prev];
          next[matchIdx] = updatedGame;
          return next;
        }
        return [updatedGame, ...prev];
      });

      // Save to localStorage immediately
      if (typeof window !== 'undefined') {
        const storedGames = localStorage.getItem('sportsync_community_games');
        if (storedGames) {
          try {
            const parsed = JSON.parse(storedGames);
            if (Array.isArray(parsed)) {
              const nextStored = parsed.map((g: any) => (g.id === gameId ? updatedGame : g));
              localStorage.setItem('sportsync_community_games', JSON.stringify(nextStored));
            }
          } catch {}
        }
      }

      // Sync to database / sessions
      const cleanNotes = (updatedGame.notes || '').replace(/\[(?:LOC|LOCATION|INVITE|HOST|COORDS):.*?\]/gi, '').trim();
      try {
        const idForDb = targetGame.sessionId || (UUID_REGEX.test(gameId) ? gameId : undefined);
        if (idForDb) {
          await store.updateOpenPlaySession(idForDb, {
            title: updatedGame.title,
            description: `${cleanNotes} [LOCATION:${updatedGame.locationName}]`,
            max_players: updatedGame.spotsTotal,
            fee_cents: updatedGame.pricePerPlayer * 100,
            start_time: updatedGame.startsAt || updatedGame.time,
            ends_at: updatedGame.endsAt ?? null,
            location_details: updatedGame.locationDetails || updatedGame.locationName,
          });
        }
      } catch (err) {
        console.warn('[SportSyncBridge] Session update fallback handled:', err);
      }

      if (typeof window !== 'undefined') {
        try {
          await fetch('/api/invitations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'update_game', game: updatedGame }),
          });
        } catch {}

        const supabase = getSupabaseClient();
        if (supabase && isSupabaseConfigured) {
          try {
            const desc = `${cleanNotes || 'Organized via SportSync Matchmaking'} [INVITE:${updatedGame.inviteCode || ''}] [HOST:${updatedGame.hostName || ''}] [LOCATION:${updatedGame.locationName}] [COORDS:${JSON.stringify(updatedGame.coordinates || [13.6218, 123.1948])}]`;
            const dbUpdates = {
              title: updatedGame.title,
              description: desc,
              max_players: updatedGame.spotsTotal,
              fee_cents: updatedGame.pricePerPlayer * 100,
              location_details: updatedGame.locationDetails || updatedGame.locationName,
              updated_at: new Date().toISOString(),
            };
            if (updatedGame.sessionId && UUID_REGEX.test(updatedGame.sessionId)) {
              await supabase.from('sessions').update(dbUpdates).eq('id', updatedGame.sessionId);
            } else if (updatedGame.inviteCode) {
              await supabase.from('sessions').update(dbUpdates).eq('invite_code', updatedGame.inviteCode);
            }
          } catch {}
        }

        window.dispatchEvent(new CustomEvent('sportsync:roster-updated', { detail: { game: updatedGame } }));
        window.dispatchEvent(new CustomEvent('sportsync:game-updated', { detail: { game: updatedGame } }));
      }

      // Notify joined players that the host updated the game
      const nonHostMembers = (targetGame.members || []).filter((m) => {
        const isHostMember = Boolean(
          (targetGame.hostId && m.id && m.id === targetGame.hostId) ||
          (targetGame.hostName && m.name && m.name.trim().toLowerCase() === targetGame.hostName.trim().toLowerCase())
        );
        return !isHostMember;
      });

      nonHostMembers.forEach((m) => {
        if (!m.name) return;
        const scheduleStr =
          updatedGame.date && updatedGame.time
            ? `${updatedGame.date} • ${updatedGame.time}`
            : updatedGame.date || updatedGame.time || '';

        const cleanMember = (m.id || m.name).trim().toLowerCase();
        const dedupeKey = `game_updated_${updatedGame.id}_${cleanMember}`;
        addNotification({
          id: `notif_update_${gameId}_${(m.id || m.name).replace(/\s+/g, '_')}`,
          type: 'match',
          title: 'Game Details Updated',
          desc: `${targetGame.hostName || 'The host'} updated details for ${updatedGame.title}.`,
          linkScreen: 'match-detail',
          recipientId: m.id,
          recipientName: m.name,
          senderName: targetGame.hostName || 'Organizer',
          senderAvatar: targetGame.hostAvatar || 'alex',
          meta: {
            event: 'game_updated',
            gameId: updatedGame.id,
            gameTitle: updatedGame.title,
            game_title: updatedGame.title,
            sport: updatedGame.sport,
            locationName: updatedGame.locationName,
            location_name: updatedGame.locationName,
            schedule: scheduleStr,
            gameDate: updatedGame.date,
            gameTime: updatedGame.time,
            hostName: targetGame.hostName,
            hostId: targetGame.hostId,
            senderName: targetGame.hostName || 'Organizer',
            senderAvatar: targetGame.hostAvatar || 'alex',
            recipientId: m.id,
            recipientName: m.name,
            dedupeKey,
          },
        });
      });

      return { success: true, game: updatedGame };
    },
    [games, isGameHost, store]
  );

  // 17. Delete Hosted Community Game and clean up related participation / booking records
  // 17. Delete Hosted Community Game and clean up related participation / booking records
  const deleteCommunityGame = useCallback(
    async (gameId: string): Promise<{ success: boolean; error?: string }> => {
      const targetGame = games.find((g) => g.id === gameId || (g.sessionId && g.sessionId === gameId));
      if (!targetGame) {
        return { success: false, error: 'Game not found.' };
      }

      if (!isGameHost(targetGame)) {
        return { success: false, error: 'Unauthorized: You can only delete games you created.' };
      }

      const { ids: deletedIds, titles: deletedTitles } = getDeletedGameTombstones();
      // Prevent duplicate processing if deletion request is repeated
      if (deletedIds.has(targetGame.id) || (targetGame.sessionId && deletedIds.has(targetGame.sessionId))) {
        return { success: true };
      }

      const sessionIdToDelete = targetGame.sessionId || (targetGame.id.startsWith('session_') || targetGame.id.includes('-') ? targetGame.id : undefined);
      const titleToDelete = targetGame.title;
      const normTitle = titleToDelete.trim().toLowerCase();
      const supabase = getSupabaseClient();

      // 1. Retrieve the list of participants BEFORE deleting the game and related records
      const participantsMap = new Map<string, { id?: string; name: string }>();

      // Extract participants from game members (excluding host)
      if (Array.isArray(targetGame.members)) {
        targetGame.members.forEach((m) => {
          if (!m || !m.name) return;
          const isHostMember = Boolean(
            (targetGame.hostName && m.name.trim().toLowerCase() === targetGame.hostName.trim().toLowerCase()) ||
            (targetGame.hostId && m.id && m.id === targetGame.hostId)
          );
          if (!isHostMember) {
            participantsMap.set(m.name.trim().toLowerCase(), { id: m.id, name: m.name });
          }
        });
      }

      // Also retrieve participants from Supabase queues if linked to a database session
      if (supabase && isSupabaseConfigured && sessionIdToDelete) {
        try {
          const { data: queueEntries } = await supabase
            .from('queues')
            .select('id, user_id, partner_names, user:users(id, full_name, nickname)')
            .eq('session_id', sessionIdToDelete);

          if (queueEntries) {
            queueEntries.forEach((qe: any) => {
              const pName = qe.user?.full_name || qe.user?.nickname || qe.partner_names?.[0];
              const pId = qe.user?.id || qe.user_id;
              if (pName) {
                const isHostQueue = Boolean(
                  (targetGame.hostName && pName.trim().toLowerCase() === targetGame.hostName.trim().toLowerCase()) ||
                  (targetGame.hostId && pId && pId === targetGame.hostId)
                );
                if (!isHostQueue) {
                  participantsMap.set(pName.trim().toLowerCase(), { id: pId, name: pName });
                }
              }
            });
          }
        } catch (err) {
          console.warn('[SportSyncBridge] Could not query participants from database before deletion:', err);
        }
      }

      const affectedParticipants = Array.from(participantsMap.values());

      // 2. Prepare individual notifications for each affected player who joined
      const scheduleStr =
        targetGame.date && targetGame.time
          ? `${targetGame.date} • ${targetGame.time}`
          : targetGame.date || targetGame.time || '';

      const deletionNotifs = affectedParticipants.map((p) => {
        const cleanPlayerKey = (p.id || p.name).trim().toLowerCase();
        const dedupeKey = `game_deleted_${targetGame.id}_${cleanPlayerKey}`;
        const desc = `The host has cancelled ${titleToDelete}, a game you joined.`;
        return {
          id: `notif_del_${targetGame.id}_${(p.id || p.name).replace(/\s+/g, '_')}`,
          type: 'match' as const,
          title: 'Game Cancelled',
          desc,
          linkScreen: 'social-home',
          recipientName: p.name,
          recipientId: p.id,
          senderName: targetGame.hostName || 'Organizer',
          senderAvatar: targetGame.hostAvatar || 'alex',
          meta: {
            event: 'game_deleted',
            gameId: targetGame.id,
            gameTitle: titleToDelete,
            game_title: titleToDelete,
            sport: targetGame.sport,
            locationName: targetGame.locationName,
            location_name: targetGame.locationName,
            schedule: scheduleStr,
            gameDate: targetGame.date,
            gameTime: targetGame.time,
            hostName: targetGame.hostName,
            hostId: targetGame.hostId,
            senderName: targetGame.hostName || 'Organizer',
            senderAvatar: targetGame.hostAvatar || 'alex',
            recipientName: p.name,
            recipientId: p.id,
            dedupeKey,
          },
        };
      });

      // 3. Deliver notifications immediately to client notification system (which handles API persistence & broadcast)
      deletionNotifs.forEach((n) => addNotification(n));

      // 5. Mark canonical game ID in permanent tombstone storage to prevent local reappearance
      markGameDeleted(targetGame.id, undefined, targetGame.sessionId);
      if (sessionIdToDelete) {
        markSessionDeleted(sessionIdToDelete);
      } else {
        markSessionDeleted(targetGame.id);
      }

      // 6. Remove the deleted game strictly by ID from affected players' joined games and dashboards
      setGames((prev) =>
        prev.filter((g) => {
          if (g.id === targetGame.id) return false;
          if (targetGame.sessionId && (g.id === targetGame.sessionId || g.sessionId === targetGame.sessionId)) return false;
          return true;
        })
      );

      // 7. Remove from localStorage sportsync_community_games and participation / bookings strictly by ID
      if (typeof window !== 'undefined') {
        const storedGames = localStorage.getItem('sportsync_community_games');
        if (storedGames) {
          try {
            const parsed = JSON.parse(storedGames);
            if (Array.isArray(parsed)) {
              const nextStored = parsed.filter((g: any) => {
                if (g.id === targetGame.id) return false;
                if (targetGame.sessionId && (g.id === targetGame.sessionId || g.sessionId === targetGame.sessionId)) return false;
                return true;
              });
              localStorage.setItem('sportsync_community_games', JSON.stringify(nextStored));
            }
          } catch {}
        }

        try {
          const rawJoined = localStorage.getItem('sportsync_joined_games');
          if (rawJoined) {
            const list = JSON.parse(rawJoined);
            if (Array.isArray(list)) {
              localStorage.setItem(
                'sportsync_joined_games',
                JSON.stringify(list.filter((id) => id !== targetGame.id && id !== targetGame.sessionId && id !== targetGame.inviteCode?.toUpperCase()))
              );
            }
          }
        } catch {}

        const storedBookings = localStorage.getItem('sportsync_my_bookings');
        if (storedBookings) {
          try {
            const parsedBookings = JSON.parse(storedBookings);
            if (Array.isArray(parsedBookings)) {
              const nextBookings = parsedBookings.filter((b: any) => {
                if (b.gameId === targetGame.id || b.sessionId === targetGame.id) return false;
                if (targetGame.sessionId && (b.gameId === targetGame.sessionId || b.sessionId === targetGame.sessionId)) return false;
                if (b.venue?.name === targetGame.locationName && b.date === targetGame.date) return false;
                return true;
              });
              localStorage.setItem('sportsync_my_bookings', JSON.stringify(nextBookings));
              setBookings(nextBookings);
            }
          } catch {}
        }

        try {
          const rawSessions = localStorage.getItem('sportsync_user_sessions');
          if (rawSessions) {
            const list = JSON.parse(rawSessions);
            if (Array.isArray(list)) {
              localStorage.setItem(
                'sportsync_user_sessions',
                JSON.stringify(list.filter((s: any) => s.id !== targetGame.id && s.id !== targetGame.sessionId))
              );
            }
          }
        } catch {}

        try {
          window.dispatchEvent(
            new CustomEvent('sportsync:game-deleted', {
              detail: {
                gameId: targetGame.id,
                sessionId: targetGame.sessionId,
                title: titleToDelete,
              },
            })
          );
        } catch {}

        try {
          const bc = new BroadcastChannel('sportsync_games_sync');
          bc.postMessage({
            type: 'GAME_DELETED',
            gameId: targetGame.id,
            sessionId: targetGame.sessionId || targetGame.id,
          });
          bc.close();
        } catch {}
      }

      // Immediately broadcast over Supabase Realtime so other devices update without refresh
      if (supabase && isSupabaseConfigured) {
        try {
          const ch = supabase.channel('sportsync-live-match-rosters');
          ch.send({
            type: 'broadcast',
            event: 'game_deleted',
            payload: {
              gameId: targetGame.id,
              sessionId: sessionIdToDelete || targetGame.id,
              inviteCode: targetGame.inviteCode,
            },
          }).catch(() => {});
        } catch {}
      }

      // Request deletion on server API with resilient dual endpoints
      let apiDeletionSuccess = false;
      try {
        const res = await fetch('/api/invitations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'delete_game',
            gameId: targetGame.id,
            sessionId: sessionIdToDelete || targetGame.id,
            inviteCode: targetGame.inviteCode,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.success) {
          apiDeletionSuccess = true;
        }
      } catch {}

      if (!apiDeletionSuccess) {
        try {
          const res = await fetch('/api/games', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'delete_game',
              gameId: targetGame.id,
              sessionId: sessionIdToDelete || targetGame.id,
              inviteCode: targetGame.inviteCode,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.success) {
            apiDeletionSuccess = true;
          }
        } catch {}
      }

      // 8. Clean up database records and store sessions permanently
      try {
        const idForDb = sessionIdToDelete || targetGame.id;
        await store.deleteOpenPlaySession(idForDb, titleToDelete);
      } catch (err) {
        console.warn('[SportSyncBridge] Session deletion fallback handled:', err);
      }

      return { success: true };
    },
    [games, isGameHost, store]
  );

  // 18. Join Community Game with host notification and Supabase persistence
  const joinCommunityGame = useCallback(
    async (gameId: string, preloadedGame?: CommunityGame): Promise<{
      success: boolean;
      game?: CommunityGame;
      xpResult?: any;
      alreadyParticipant?: boolean;
      message?: string;
      error?: string;
    }> => {
      const targetGame = games.find((g) => g.id === gameId) || preloadedGame;
      if (!targetGame) {
        return { success: false, message: 'Game not found.' };
      }

      // 0. Prevent hosts from joining their own games as regular participants
      if (isGameHost(targetGame)) {
        return {
          success: false,
          message: 'You are the host of this match and are already managing this game.',
        };
      }

      // 0b. Game status validation: only active games with slots can be joined
      if ((targetGame as any).status === 'cancelled') {
        return {
          success: false,
          message: 'This match was cancelled or deleted by the organizer.',
        };
      }
      if ((targetGame as any).status === 'completed') {
        return {
          success: false,
          message: 'This match has already completed.',
        };
      }

      const userName = userProfile.name || 'Player';

      if (targetGame.visibility === 'Invite' || !targetGame.isPublic) {
        const isHost = Boolean(
          (targetGame.hostName && userName && targetGame.hostName.trim().toLowerCase() === userName.trim().toLowerCase()) ||
          (targetGame.hostId && userProfile.id && targetGame.hostId === userProfile.id)
        );
        const isDirectlyInvited = Boolean(
          targetGame.invitedPlayers?.some(
            (ip) =>
              (ip.name && userName && ip.name.trim().toLowerCase() === userName.trim().toLowerCase()) ||
              (ip.id && userProfile.id && ip.id === userProfile.id)
          )
        );
        let hasUnlockedToken = false;
        if (typeof window !== 'undefined' && targetGame.inviteCode) {
          try {
            const raw = localStorage.getItem('sportsync_unlocked_invites');
            const unlockedList: string[] = raw ? JSON.parse(raw) : [];
            hasUnlockedToken =
              unlockedList.includes(targetGame.inviteCode.toUpperCase()) ||
              unlockedList.includes(targetGame.id);
          } catch {}
        }

        if (!isHost && !isDirectlyInvited && !hasUnlockedToken) {
          return {
            success: false,
            message: 'This is an invite-only game. You can only join if the host has invited you.',
          };
        }
      }

      // 1. Check if current user is already in targetGame members
      const currentUserId = userProfile.id || store.currentUser.id;
      const isAlreadyParticipant = targetGame.members.some(
        (m) =>
          (userName && m.name && m.name.trim().toLowerCase() === userName.trim().toLowerCase()) ||
          (currentUserId && m.id && m.id === currentUserId)
      );

      if (isAlreadyParticipant) {
        // Do not notify the host if the player is already a participant
        return {
          success: false,
          alreadyParticipant: true,
          message: 'You have already joined this match roster.',
        };
      }

      // 1b. Prevent joining a game whose schedule and location overlap with an already-joined game
      const overlappingGame = findOverlappingJoinedGame(targetGame, games, currentUserId, userName);
      if (overlappingGame) {
        const overlapMsg = `Schedules will overlap: you already joined "${overlappingGame.title}" at ${overlappingGame.locationName} (${overlappingGame.date}${overlappingGame.time ? ` · ${overlappingGame.time}` : ''}).`;
        return {
          success: false,
          message: overlapMsg,
          error: overlapMsg,
        };
      }

      // 2. Check if roster is full (null capacity = unlimited / open to all)
      if (targetGame.status === 'full' || (targetGame.spotsTotal !== null && targetGame.spotsJoined >= targetGame.spotsTotal)) {
        return {
          success: false,
          message: 'This game roster is already full.',
        };
      }

      // 3. Save the join operation in Supabase before generating host notification
      const supabase = getSupabaseClient();
      const isUuid = (val?: string) =>
        typeof val === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

      const extractUuid = (val?: string) => {
        if (!val) return null;
        const m = val.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
        return m ? m[0] : null;
      };

      let sessionIdForDb: string | undefined =
        extractUuid(targetGame.sessionId) || extractUuid(targetGame.id) || undefined;

      if (supabase && isSupabaseConfigured && !sessionIdForDb) {
        if (targetGame.inviteCode) {
          try {
            const { data: dbSession } = await supabase
              .from('sessions')
              .select('id')
              .ilike('invite_code', targetGame.inviteCode.trim())
              .limit(1)
              .maybeSingle();
            if (dbSession?.id && isUuid(dbSession.id)) {
              sessionIdForDb = dbSession.id;
            }
          } catch {}
        }
        if (!sessionIdForDb) {
          try {
            const { data: dbSession } = await supabase
              .from('sessions')
              .select('id')
              .ilike('title', targetGame.title.trim())
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle();
            if (dbSession?.id && isUuid(dbSession.id)) {
              sessionIdForDb = dbSession.id;
            }
          } catch {}
        }
      }

      if (supabase && isSupabaseConfigured && sessionIdForDb) {
        try {
          let userDbId = userProfile.id;
          if (!userDbId || userDbId === 'usr_auth' || userDbId.startsWith('usr_')) {
            const { data: authData } = await supabase.auth.getUser();
            if (authData?.user?.id) {
              const { data: pubUser } = await supabase
                .from('users')
                .select('id')
                .or(`id.eq.${authData.user.id},auth_id.eq.${authData.user.id}`)
                .maybeSingle();
              if (pubUser?.id) userDbId = pubUser.id;
            }
          } else if (isUuid(userDbId)) {
            const { data: pubUser } = await supabase
              .from('users')
              .select('id')
              .or(`id.eq.${userDbId},auth_id.eq.${userDbId}`)
              .maybeSingle();
            if (pubUser?.id) userDbId = pubUser.id;
          }

          if (!userDbId || userDbId.startsWith('usr_')) {
            const { data: anyUser } = await supabase
              .from('users')
              .select('id')
              .limit(1)
              .maybeSingle();
            if (anyUser?.id) userDbId = anyUser.id;
          }

          if (userDbId && isUuid(userDbId)) {
            const nextSpots = targetGame.spotsJoined + 1;
            const nowIso = new Date().toISOString();
            let joinRecorded = false;
            let alreadyJoined = false;

            // 1. Try session_participants table with required columns (session_id, user_id, status, joined_at)
            try {
              const { error: partErr } = await supabase
                .from('session_participants')
                .insert({
                  session_id: sessionIdForDb,
                  user_id: userDbId,
                  status: 'joined',
                  joined_at: nowIso,
                });

              if (!partErr) {
                joinRecorded = true;
              } else if (
                partErr.code === '23505' ||
                partErr.message?.toLowerCase().includes('duplicate') ||
                partErr.message?.toLowerCase().includes('unique')
              ) {
                alreadyJoined = true;
                joinRecorded = true;
              }
            } catch {}

            // 2. Try game_rosters table with required columns (session_id, user_id, status, joined_at)
            if (!joinRecorded) {
              try {
                const { error: rosterErr } = await supabase
                  .from('game_rosters')
                  .insert({
                    session_id: sessionIdForDb,
                    user_id: userDbId,
                    status: 'joined',
                    joined_at: nowIso,
                  });

                if (!rosterErr) {
                  joinRecorded = true;
                } else if (
                  rosterErr.code === '23505' ||
                  rosterErr.message?.toLowerCase().includes('duplicate') ||
                  rosterErr.message?.toLowerCase().includes('unique')
                ) {
                  alreadyJoined = true;
                  joinRecorded = true;
                }
              } catch {}
            }

            // 3. Try queues table
            if (!joinRecorded) {
              try {
                const { error: queueErr } = await supabase.from('queues').insert({
                  session_id: sessionIdForDb,
                  user_id: userDbId,
                  queue_number: nextSpots,
                  group_size: 1,
                  status: 'waiting',
                  partner_names: [userName],
                  joined_at: nowIso,
                });

                if (!queueErr) {
                  joinRecorded = true;
                } else if (
                  queueErr.code === '23505' ||
                  queueErr.message?.toLowerCase().includes('duplicate') ||
                  queueErr.message?.toLowerCase().includes('unique') ||
                  queueErr.message?.toLowerCase().includes('already exists')
                ) {
                  alreadyJoined = true;
                  joinRecorded = true;
                } else {
                  console.warn('[SportSyncBridge] Queue write info:', queueErr.message);
                }
              } catch (qEx: any) {
                console.warn('[SportSyncBridge] Queue write exception:', qEx);
              }
            }

            if (alreadyJoined) {
              return {
                success: false,
                alreadyParticipant: true,
                message: 'You have already joined this match roster.',
              };
            }

            // Update current players count and status in session
            const nextDbStatus =
              targetGame.spotsTotal !== null && nextSpots >= targetGame.spotsTotal ? 'full' : 'active';
            try {
              await supabase
                .from('sessions')
                .update({ current_players_count: nextSpots, status: nextDbStatus, updated_at: nowIso })
                .eq('id', sessionIdForDb);
            } catch {}
          }
        } catch (dbErr: any) {
          console.warn('[SportSyncBridge] Join operation note:', dbErr?.message);
        }
      }

      // 4. Update local game state
      const userAvatar = (userProfile.avatarId || 'alex') as AvatarId;
      const alreadyHasMember = targetGame.members.some(
        (m) =>
          (userName && m.name.trim().toLowerCase() === userName.trim().toLowerCase()) ||
          (userProfile.id && m.id && m.id === userProfile.id)
      );
      const nextMembers = alreadyHasMember
        ? targetGame.members
        : [...targetGame.members, { name: userName, avatar: userAvatar, id: userProfile.id }];

      const rawNextJoined = Math.max(nextMembers.length, targetGame.spotsJoined + (alreadyHasMember ? 0 : 1));
      const nextSpotsJoined =
        targetGame.spotsTotal === null ? rawNextJoined : Math.min(targetGame.spotsTotal, rawNextJoined);
      const nextGameStatus: CommunityGame['status'] =
        targetGame.spotsTotal !== null && nextSpotsJoined >= targetGame.spotsTotal ? 'full' : 'upcoming';
      const updatedGame: CommunityGame = {
        ...targetGame,
        spotsJoined: nextSpotsJoined,
        status: nextGameStatus,
        members: nextMembers,
      };

      setGames((prev) => {
        const matchIdx = prev.findIndex(
          (g) => g.id === gameId || (updatedGame.sessionId && g.sessionId === updatedGame.sessionId) || (updatedGame.inviteCode && g.inviteCode && g.inviteCode.toUpperCase() === updatedGame.inviteCode.toUpperCase())
        );
        if (matchIdx >= 0) {
          const next = [...prev];
          const nextRowJoined = Math.max(nextMembers.length, next[matchIdx].spotsJoined + (alreadyHasMember ? 0 : 1));
          next[matchIdx] = {
            ...next[matchIdx],
            ...updatedGame,
            members: nextMembers,
            spotsJoined: targetGame.spotsTotal === null ? nextRowJoined : Math.min(targetGame.spotsTotal, nextRowJoined),
          };
          return next;
        }
        return [updatedGame, ...prev];
      });

      if (typeof window !== 'undefined') {
        try {
          const storedGames = localStorage.getItem('sportsync_community_games');
          if (storedGames) {
            const parsed = JSON.parse(storedGames);
            if (Array.isArray(parsed)) {
              const nextStored = parsed.map((g: any) => (g.id === gameId ? updatedGame : g));
              localStorage.setItem('sportsync_community_games', JSON.stringify(nextStored));
            }
          }
        } catch {}
      }

      let finalizedGame: CommunityGame = updatedGame;

      if (typeof window !== 'undefined') {
        let authToken: string | null = null;
        try {
          authToken = localStorage.getItem('sportsync-auth-token') || localStorage.getItem('sb-access-token');
        } catch {}

        try {
          const apiRes = await fetch('/api/invitations', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
            },
            body: JSON.stringify({
              action: 'accept',
              game: updatedGame,
              inviteCode: targetGame.inviteCode,
              participant: {
                id: userProfile.id,
                name: userName,
                avatar: userAvatar,
                email: (userProfile as any).email,
              },
            }),
          });
          const apiData = await apiRes.json();
          if (!apiRes.ok || !apiData.success) {
            console.warn('[SportSyncBridge] API invitation acceptance warning:', apiData?.error);
            // If the game was deleted/cancelled (410) or filled concurrently (409), roll back optimistic join
            if (
              apiData?.error === 'Event No Longer Available' ||
              apiRes.status === 410 ||
              apiRes.status === 409 ||
              apiRes.status === 403
            ) {
              setGames((prev) =>
                prev.map((g) => {
                  const isTarget =
                    g.id === gameId ||
                    (targetGame.sessionId && g.sessionId === targetGame.sessionId);
                  if (!isTarget) return g;
                  return apiRes.status === 409
                    ? {
                        ...targetGame,
                        status: 'full',
                        spotsJoined: targetGame.spotsTotal ?? targetGame.spotsJoined,
                      }
                    : targetGame;
                })
              );
              if (sessionIdForDb || gameId) {
                syncSessionRoster(sessionIdForDb || gameId, true);
              }
              return {
                success: false,
                error: apiData?.error || 'This match roster is already full.',
                message: apiData?.error || 'This match roster is already full.',
              };
            }
          } else if (apiData.game) {
            finalizedGame = apiData.game;
            setGames((prev) =>
              prev.map((g) =>
                g.id === gameId || (finalizedGame.sessionId && g.sessionId === finalizedGame.sessionId) || (finalizedGame.inviteCode && g.inviteCode && g.inviteCode.toUpperCase() === finalizedGame.inviteCode.toUpperCase())
                  ? { ...g, ...finalizedGame }
                  : g
              )
            );
          }
        } catch (e: any) {
          console.warn('[SportSyncBridge] API invitation acceptance call warning:', e);
        }

        try {
          const bc = new BroadcastChannel('sportsync_games_sync');
          bc.postMessage({ type: 'ROSTER_UPDATED', game: finalizedGame });
          bc.close();
        } catch {}

        try {
          window.dispatchEvent(new CustomEvent('sportsync:roster-updated', { detail: { game: finalizedGame } }));
        } catch {}
      }

      // 5. Notify the Host Immediately When a Player Joins Their Game
      // Example notification: "John Doe joined your game, Basketball Match."
      let resolvedHostName = targetGame.hostName || '';
      let resolvedHostId = targetGame.hostId || '';
      if (!resolvedHostName && (targetGame as any).notes) {
        const m = (targetGame as any).notes.match(/\[HOST:(.*?)\]/i);
        if (m) resolvedHostName = m[1].trim();
      }
      if (!resolvedHostName && targetGame.members && targetGame.members.length > 0) {
        resolvedHostName = targetGame.members[0].name;
        resolvedHostId = resolvedHostId || targetGame.members[0].id || '';
      }

      const gameTitle = targetGame.title;

      const isHostSelf = Boolean(
        (resolvedHostName && userName && resolvedHostName.trim().toLowerCase() === userName.trim().toLowerCase()) ||
        (resolvedHostId && userProfile.id && resolvedHostId === userProfile.id)
      );

      if (!isHostSelf && (resolvedHostName || resolvedHostId)) {
        const cleanHost = (resolvedHostId || resolvedHostName).trim().toLowerCase();
        const cleanJoiner = (userProfile.id || userName).trim().toLowerCase();
        const dedupeKey = `player_joined_${targetGame.id}_${cleanJoiner}_${cleanHost}`;
        const notifId = `notif_join_${targetGame.id}_${(userProfile.id || userName).replace(/\s+/g, '_')}`;
        const hostNotifDesc = `${userName} joined your game, ${gameTitle}.`;
        const scheduleStr =
          targetGame.date && targetGame.time
            ? `${targetGame.date} • ${targetGame.time}`
            : targetGame.date || targetGame.time || '';

        addNotification({
          id: notifId,
          type: 'match',
          title: 'Player Joined Your Game',
          desc: hostNotifDesc,
          linkScreen: 'match-detail',
          recipientName: resolvedHostName,
          recipientId: resolvedHostId,
          senderName: userName,
          senderAvatar: userAvatar,
          meta: {
            event: 'player_joined',
            gameId: targetGame.id,
            sessionId: targetGame.sessionId || targetGame.id,
            matchId: targetGame.id,
            gameTitle,
            game_title: gameTitle,
            sport: targetGame.sport,
            locationName: targetGame.locationName,
            location_name: targetGame.locationName,
            schedule: scheduleStr,
            gameDate: targetGame.date,
            gameTime: targetGame.time,
            joiningPlayerId: userProfile.id,
            joining_player_id: userProfile.id,
            joiningPlayerName: userName,
            joining_player_name: userName,
            joiningPlayerAvatar: userAvatar,
            joining_player_avatar: userAvatar,
            sender_name: userName,
            sender_avatar: userAvatar,
            senderName: userName,
            senderAvatar: userAvatar,
            hostName: resolvedHostName,
            host_name: resolvedHostName,
            hostId: resolvedHostId,
            host_id: resolvedHostId,
            recipientName: resolvedHostName,
            recipientId: resolvedHostId,
            dedupeKey,
          },
        });
      }

      // 6. Notify the joining player
      addNotification({
        id: `notif_joined_${targetGame.id}_${userProfile.id || userName.replace(/\s+/g, '_')}`,
        type: 'match',
        title: 'Match Roster Confirmed',
        desc: `You joined "${gameTitle}". Spot reserved!`,
        linkScreen: 'match-detail',
        recipientId: userProfile.id,
        recipientName: userName,
        meta: {
          event: 'match_joined',
          gameId: targetGame.id,
          gameTitle,
          dedupeKey: `match_joined_${targetGame.id}_${(userProfile.id || userName).trim().toLowerCase()}`,
        },
      });

      const xpResult = awardXp(30, 'joining a game roster', { applyStreakMultiplier: true });

      return {
        success: true,
        game: finalizedGame,
        xpResult,
      };
    },
    [games, userProfile.name, userProfile.id, userProfile.avatarId, awardXp]
  );

  const addExternalGame = useCallback((game: CommunityGame) => {
    if (!game || !game.id) return;
    setGames((prev) => {
      const idx = prev.findIndex(
        (g) => g.id === game.id || (game.inviteCode && g.inviteCode === game.inviteCode)
      );
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], ...game };
        return copy;
      }
      return [game, ...prev];
    });
  }, []);

  const acceptGameInvitation = useCallback(
    async (inviteCode: string): Promise<{ success: boolean; game?: CommunityGame; message?: string }> => {
      const cleanCode = inviteCode.trim().toUpperCase();
      let targetGame = games.find(
        (g) => (g.inviteCode && g.inviteCode.toUpperCase() === cleanCode) || g.id === cleanCode
      );

      if (!targetGame && typeof window !== 'undefined') {
        try {
          const res = await fetch(`/api/invitations?code=${encodeURIComponent(cleanCode)}`);
          if (res.ok) {
            const data = await res.json();
            if (data.success && data.game) {
              targetGame = data.game;
              addExternalGame(data.game);
            }
          }
        } catch {}
      }

      if (!targetGame) {
        return { success: false, message: 'Invitation not found.' };
      }

      if (typeof window !== 'undefined') {
        try {
          const raw = localStorage.getItem('sportsync_unlocked_invites');
          const list: string[] = raw ? JSON.parse(raw) : [];
          if (!list.includes(cleanCode)) list.push(cleanCode);
          if (targetGame.inviteCode && !list.includes(targetGame.inviteCode.toUpperCase())) {
            list.push(targetGame.inviteCode.toUpperCase());
          }
          if (!list.includes(targetGame.id)) list.push(targetGame.id);
          localStorage.setItem('sportsync_unlocked_invites', JSON.stringify(list));
        } catch {}
      }

      if (typeof window !== 'undefined') {
        try {
          const raw = localStorage.getItem('sportsync_joined_games');
          const list: string[] = raw ? JSON.parse(raw) : [];
          if (!list.includes(targetGame.id)) list.push(targetGame.id);
          if (targetGame.sessionId && !list.includes(targetGame.sessionId)) list.push(targetGame.sessionId);
          if (cleanCode && !list.includes(cleanCode)) list.push(cleanCode);
          if (targetGame.inviteCode && !list.includes(targetGame.inviteCode.toUpperCase())) list.push(targetGame.inviteCode.toUpperCase());
          localStorage.setItem('sportsync_joined_games', JSON.stringify(list));
        } catch {}
      }

      const joinResult = await joinCommunityGame(targetGame.id, targetGame);

      if (joinResult.success && joinResult.game) {
        try { store.refreshSessions?.(); } catch {}
        return {
          success: true,
          game: joinResult.game,
          message: 'Invitation accepted! You have joined the match roster.',
        };
      }

      if (joinResult.alreadyParticipant) {
        return {
          success: true,
          game: targetGame,
          message: 'You have already accepted this invitation.',
        };
      }

      return {
        success: false,
        message: joinResult.message || 'Failed to accept invitation.',
      };
    },
    [games, joinCommunityGame, addExternalGame]
  );

  const declineGameInvitation = useCallback(
    (inviteCode: string): void => {
      const cleanCode = inviteCode.trim().toUpperCase();
      if (typeof window !== 'undefined') {
        try {
          const raw = localStorage.getItem('sportsync_unlocked_invites');
          const list: string[] = raw ? JSON.parse(raw) : [];
          const next = list.filter((c) => c !== cleanCode);
          localStorage.setItem('sportsync_unlocked_invites', JSON.stringify(next));
        } catch {}
      }
    },
    []
  );

  const removeParticipantFromGame = useCallback(
    async (
      gameId: string,
      participant: { id?: string; name: string }
    ): Promise<{ success: boolean; game?: CommunityGame; error?: string }> => {
      const targetGame = games.find((g) => g.id === gameId);
      if (!targetGame) {
        return { success: false, error: 'Game not found.' };
      }

      if (!isGameHost(targetGame)) {
        return { success: false, error: 'Unauthorized: Only the host can remove players.' };
      }

      const isHostSelf = Boolean(
        (participant.id && targetGame.hostId && participant.id === targetGame.hostId) ||
        (participant.name && targetGame.hostName && participant.name.trim().toLowerCase() === targetGame.hostName.trim().toLowerCase())
      );
      if (isHostSelf) {
        return { success: false, error: 'Cannot remove the host organizer.' };
      }

      try {
        const res = await fetch('/api/invitations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'remove_participant',
            game: targetGame,
            participantId: participant.id,
            participantName: participant.name,
            hostId: userProfile.id,
            hostName: userProfile.name,
          }),
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          return { success: false, error: data.error || 'Failed to remove player from database.' };
        }

        const updatedGame: CommunityGame = data.game || {
          ...targetGame,
          spotsJoined: Math.max(1, targetGame.spotsJoined - 1),
          members: targetGame.members.filter(
            (m) => (participant.id ? m.id !== participant.id : m.name.trim().toLowerCase() !== participant.name.trim().toLowerCase())
          ),
        };

        setGames((prev) => prev.map((g) => (g.id === gameId ? updatedGame : g)));

        if (typeof window !== 'undefined') {
          try {
            const storedGames = localStorage.getItem('sportsync_community_games');
            if (storedGames) {
              const parsed = JSON.parse(storedGames);
              if (Array.isArray(parsed)) {
                const nextStored = parsed.map((g: any) => (g.id === gameId ? updatedGame : g));
                localStorage.setItem('sportsync_community_games', JSON.stringify(nextStored));
              }
            }
          } catch {}

          try {
            const bc = new BroadcastChannel('sportsync_games_sync');
            bc.postMessage({ type: 'ROSTER_UPDATED', game: updatedGame });
            bc.close();
          } catch {}

          try {
            window.dispatchEvent(new CustomEvent('sportsync:roster-updated', { detail: { game: updatedGame } }));
          } catch {}
        }

        // Notify the removed player
        const scheduleStr =
          targetGame.date && targetGame.time
            ? `${targetGame.date} • ${targetGame.time}`
            : targetGame.date || targetGame.time || '';

        const cleanParticipant = (participant.id || participant.name || 'player').trim().toLowerCase();
        const dedupeKey = `participant_removed_${gameId}_${cleanParticipant}`;
        addNotification({
          id: `notif_rem_${gameId}_${(participant.id || participant.name || 'player').replace(/\s+/g, '_')}`,
          type: 'match',
          title: 'Removed from Match Roster',
          desc: `The match organizer removed you from ${targetGame.title}.`,
          linkScreen: 'social-home',
          recipientId: participant.id,
          recipientName: participant.name,
          senderName: targetGame.hostName || 'Organizer',
          senderAvatar: targetGame.hostAvatar || 'alex',
          meta: {
            event: 'participant_removed',
            gameId: targetGame.id,
            gameTitle: targetGame.title,
            game_title: targetGame.title,
            sport: targetGame.sport,
            locationName: targetGame.locationName,
            location_name: targetGame.locationName,
            schedule: scheduleStr,
            hostName: targetGame.hostName,
            hostId: targetGame.hostId,
            senderName: targetGame.hostName || 'Organizer',
            senderAvatar: targetGame.hostAvatar || 'alex',
            recipientId: participant.id,
            recipientName: participant.name,
            dedupeKey,
          },
        });

        return { success: true, game: updatedGame };
      } catch (err: any) {
        return { success: false, error: err?.message || 'Failed to remove player.' };
      }
    },
    [games, isGameHost, userProfile.id, userProfile.name]
  );

  const toggleHostParticipation = useCallback(
    async (
      gameId: string,
      participate: boolean
    ): Promise<{ success: boolean; game?: CommunityGame; error?: string }> => {
      const targetGame = games.find((g) => g.id === gameId);
      if (!targetGame) {
        return { success: false, error: 'Game not found.' };
      }

      if (!isGameHost(targetGame)) {
        return { success: false, error: 'Unauthorized: Only the host can toggle participation.' };
      }

      try {
        const res = await fetch('/api/invitations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'toggle_host_participation',
            game: targetGame,
            hostId: userProfile.id,
            hostName: userProfile.name,
            hostAvatar: userProfile.avatarId || 'alex',
            participate,
          }),
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          return { success: false, error: data.error || 'Failed to update participation.' };
        }

        const updatedGame: CommunityGame = data.game || {
          ...targetGame,
          spotsJoined: participate
            ? targetGame.spotsTotal === null
              ? targetGame.spotsJoined + 1
              : Math.min(targetGame.spotsTotal, targetGame.spotsJoined + 1)
            : Math.max(0, targetGame.spotsJoined - 1),
          members: participate
            ? [
                { id: userProfile.id, name: userProfile.name, avatar: (userProfile.avatarId || 'alex') as any },
                ...targetGame.members.filter((m) => m.id !== userProfile.id && m.name.trim().toLowerCase() !== userProfile.name.trim().toLowerCase()),
              ]
            : targetGame.members.filter((m) => m.id !== userProfile.id && m.name.trim().toLowerCase() !== userProfile.name.trim().toLowerCase()),
        };

        setGames((prev) => prev.map((g) => (g.id === gameId ? updatedGame : g)));

        if (typeof window !== 'undefined') {
          try {
            const raw = localStorage.getItem('sportsync_joined_games');
            let list: string[] = raw ? JSON.parse(raw) : [];
            if (participate) {
              if (!list.includes(targetGame.id)) list.push(targetGame.id);
              if (targetGame.sessionId && !list.includes(targetGame.sessionId)) list.push(targetGame.sessionId);
            } else {
              list = list.filter((id) => id !== targetGame.id && id !== targetGame.sessionId);
            }
            localStorage.setItem('sportsync_joined_games', JSON.stringify(list));
          } catch {}

          try {
            const storedGames = localStorage.getItem('sportsync_community_games');
            if (storedGames) {
              const parsed = JSON.parse(storedGames);
              if (Array.isArray(parsed)) {
                const nextStored = parsed.map((g: any) => (g.id === gameId ? updatedGame : g));
                localStorage.setItem('sportsync_community_games', JSON.stringify(nextStored));
              }
            }
          } catch {}

          try {
            const bc = new BroadcastChannel('sportsync_games_sync');
            bc.postMessage({ type: 'ROSTER_UPDATED', game: updatedGame });
            bc.close();
          } catch {}

          try {
            window.dispatchEvent(new CustomEvent('sportsync:roster-updated', { detail: { game: updatedGame } }));
          } catch {}
        }

        return { success: true, game: updatedGame };
      } catch (err: any) {
        return { success: false, error: err?.message || 'Failed to toggle participation.' };
      }
    },
    [games, isGameHost, userProfile.id, userProfile.name, userProfile.avatarId]
  );

  // 19. Leave Community Game
  const leaveCommunityGame = useCallback(
    async (gameId: string) => {
      let updatedGame: CommunityGame | null = null;
      const targetGame = games.find((g) => g.id === gameId || (g.sessionId && g.sessionId === gameId));

      setGames((prev) =>
        prev.map((g) => {
          if (g.id === gameId || (targetGame?.sessionId && g.sessionId === targetGame.sessionId)) {
            const isMember = g.members.some(
              (m) =>
                (userProfile.name && m.name.trim().toLowerCase() === userProfile.name.trim().toLowerCase()) ||
                (userProfile.id && m.id && m.id === userProfile.id)
            );
            if (!isMember) return g;
            updatedGame = {
              ...g,
              spotsJoined: Math.max(0, g.spotsJoined - 1),
              members: g.members.filter(
                (m) =>
                  (!userProfile.name || m.name.trim().toLowerCase() !== userProfile.name.trim().toLowerCase()) &&
                  (!userProfile.id || !m.id || m.id !== userProfile.id)
              ),
            };
            return updatedGame;
          }
          return g;
        })
      );

      if (typeof window !== 'undefined') {
        try {
          const raw = localStorage.getItem('sportsync_joined_games');
          if (raw) {
            const list: string[] = JSON.parse(raw);
            if (Array.isArray(list)) {
              const next = list.filter(
                (id) =>
                  id !== gameId &&
                  (!targetGame?.sessionId || id !== targetGame.sessionId) &&
                  (!targetGame?.inviteCode || id !== targetGame.inviteCode.toUpperCase())
              );
              localStorage.setItem('sportsync_joined_games', JSON.stringify(next));
            }
          }
        } catch {}

        if (updatedGame) {
          try {
            const storedGames = localStorage.getItem('sportsync_community_games');
            if (storedGames) {
              const parsed = JSON.parse(storedGames);
              if (Array.isArray(parsed)) {
                const nextStored = parsed.map((g: any) =>
                  g.id === gameId || (targetGame?.sessionId && g.sessionId === targetGame.sessionId) ? updatedGame : g
                );
                localStorage.setItem('sportsync_community_games', JSON.stringify(nextStored));
              }
            }
          } catch {}

          try {
            const bc = new BroadcastChannel('sportsync_games_sync');
            bc.postMessage({ type: 'ROSTER_UPDATED', game: updatedGame });
            bc.close();
          } catch {}

          try {
            window.dispatchEvent(new CustomEvent('sportsync:roster-updated', { detail: { game: updatedGame } }));
          } catch {}

          try {
            await fetch('/api/invitations', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'leave_game',
                game: targetGame || updatedGame,
                participantId: userProfile.id,
                participantName: userProfile.name,
              }),
            });
          } catch {}
        }
      }

      if (updatedGame) {
        const leftGame = updatedGame as CommunityGame;
        addNotification({
          id: `notif_left_${gameId}_${userProfile.id || userProfile.name.replace(/\s+/g, '_')}`,
          type: 'match',
          title: 'Left Match Roster',
          desc: `You have left ${leftGame.title || 'the game'}. Your spot was reopened for other players.`,
          linkScreen: 'social-home',
          recipientId: userProfile.id,
          recipientName: userProfile.name,
          meta: {
            event: 'left_match',
            gameId,
          },
        });

        // Also notify the host that a player left
        if (leftGame.hostName && leftGame.hostName !== userProfile.name) {
          addNotification({
            id: `notif_member_left_${gameId}_${userProfile.name.replace(/\s+/g, '_')}`,
            type: 'match',
            title: 'Player Left Game Lineup',
            desc: `${userProfile.name} left your game, ${leftGame.title}. Their spot is now open.`,
            linkScreen: 'social-home',
            recipientId: leftGame.hostId,
            recipientName: leftGame.hostName,
            meta: {
              event: 'member_left',
              gameId,
              leavingPlayerName: userProfile.name,
            },
          });
        }
      }

      return {
        game: updatedGame,
        message: 'Successfully left game roster.',
      };
    },
    [games, userProfile.name, userProfile.id]
  );

  // 17. Reserve Court / Venue Booking
  const createReservation = useCallback(
    (details: {
      venue: Venue;
      court: string;
      date: string;
      slot: string;
      price: number;
      bookingReference?: string;
      status?: 'pending' | 'confirmed';
    }) => {
      const bookingId = details.bookingReference || `BK-${Math.floor(10000 + Math.random() * 90000)}`;
      const bookingStatus = details.status || 'pending';
      const cleanDate = details.date || new Date().toISOString().split('T')[0];

      const newBooking: SportSyncBookingItem = {
        id: bookingId,
        venue: details.venue,
        court: details.court,
        date: cleanDate,
        time: details.slot,
        price: details.price,
        status: bookingStatus,
        createdAt: new Date().toISOString(),
      };

      setBookings((prev) => [newBooking, ...prev]);

      // Real-time notification for court reservation request (sent to player)
      addNotification({
        id: `notif_bk_${bookingId}`,
        type: 'booking',
        title: bookingStatus === 'confirmed' ? 'Court Booking Confirmed' : 'Booking Request Submitted',
        desc: bookingStatus === 'confirmed'
          ? `${details.venue.name}: ${details.court} reserved for ${cleanDate} at ${details.slot}.`
          : `${details.venue.name}: ${details.court} request submitted for ${cleanDate} at ${details.slot}. Awaiting venue confirmation.`,
        linkScreen: 'my-bookings',
        recipientId: userProfile.id,
        recipientName: userProfile.name,
        meta: {
          event: bookingStatus === 'confirmed' ? 'court_reserved' : 'booking_requested',
          bookingId,
          venueName: details.venue.name,
          court: details.court,
          date: cleanDate,
          slot: details.slot,
          status: bookingStatus,
        },
      });

      // Also notify the venue owner / faculty of the pending request
      if (bookingStatus === 'pending') {
        addNotification({
          id: `notif_faculty_bk_${bookingId}`,
          type: 'booking',
          title: 'New Booking Request',
          desc: `Player ${userProfile.name} requested ${details.court} on ${cleanDate} (${details.slot}). Action required in Facility Portal.`,
          linkScreen: 'organizer',
          recipientId: (details.venue as any)?.owner_id || 'faculty',
          meta: {
            event: 'new_pending_booking',
            bookingId,
            venueId: details.venue.id,
            court: details.court,
            date: cleanDate,
            slot: details.slot,
          },
        });
      }

      // Award XP
      awardXp(60, 'submitting court reservation', { applyStreakMultiplier: true });

      try {
        const venueObj = store.venues.find((v) => v.id === details.venue.id) || details.venue;
        const matchedCourt =
          venueObj?.courts?.find((c: any) => c.name === details.court || c.id === (details as any).courtId) ||
          venueObj?.courts?.[0];
        const resolvedCourtId = matchedCourt?.id || (details as any).courtId || `${details.venue.id}_c1`;

        const effectiveName =
          store.currentUser.full_name ||
          userProfile.name ||
          (typeof window !== 'undefined' ? localStorage.getItem('sportsync_user_name') : '') ||
          'Player';
        const effectiveEmail =
          store.currentUser.email ||
          (userProfile as any).email ||
          (typeof window !== 'undefined' ? localStorage.getItem('sportsync_user_email') : '') ||
          '';
        const effectivePhone = store.currentUser.phone || (userProfile as any).phone || '';

        store.createBooking({
          id: bookingId,
          booking_reference: bookingId,
          user_id: store.currentUser.id || userProfile.id || 'sportsync_player',
          user: {
            id: store.currentUser.id || userProfile.id || 'sportsync_player',
            full_name: effectiveName,
            email: effectiveEmail,
            phone: effectivePhone,
          } as any,
          notes: `[CUSTOMER:${effectiveName}|${effectiveEmail}|${effectivePhone}]`,
          venue_id: details.venue.id,
          court_id: resolvedCourtId,
          sport: (details.venue as any)?.sport || 'pickleball',
          booking_date: cleanDate.includes('-') ? cleanDate : new Date().toISOString().split('T')[0],
          start_time: details.slot.split('–')[0]?.trim() || details.slot.split('-')[0]?.trim() || '10:00',
          end_time: details.slot.split('–')[1]?.trim() || details.slot.split('-')[1]?.trim() || '11:30',
          duration_minutes: 90,
          court_rate_cents: details.price * 100,
          booking_amount_cents: details.price * 100,
          platform_fee_cents: 0,
          total_amount_cents: details.price * 100,
          status: bookingStatus as any,
          payment_status: 'approved',
          created_at: new Date().toISOString(),
          venue: venueObj as any,
          court: {
            id: resolvedCourtId,
            name: details.court,
          } as any,
        });
      } catch (err) {
        console.warn('[SportSyncBridge] Global store createBooking warning handled:', err);
      }

      return newBooking;
    },
    [awardXp, store, userProfile.id, userProfile.name]
  );

  const confirmReservation = useCallback(
    async (bookingId: string) => {
      await store.updateBookingStatus(bookingId, 'confirmed');
      setBookings((prev) =>
        prev.map((b) => (b.id === bookingId ? { ...b, status: 'confirmed' } : b))
      );
      await store.refreshBookings?.();
    },
    [store]
  );

  const rejectReservation = useCallback(
    async (bookingId: string, reason?: string) => {
      await store.updateBookingStatus(bookingId, 'rejected', reason);
      setBookings((prev) =>
        prev.map((b) =>
          b.id === bookingId
            ? { ...b, status: 'rejected', rejectionReason: reason }
            : b
        )
      );
      await store.refreshBookings?.();
    },
    [store]
  );

  const cancelReservation = useCallback(
    async (bookingId: string) => {
      await store.updateBookingStatus(bookingId, 'cancelled');
      setBookings((prev) =>
        prev.map((b) => (b.id === bookingId ? { ...b, status: 'cancelled' } : b))
      );
      await store.refreshBookings?.();
    },
    [store]
  );

  // 18. Complete Onboarding
  const completeOnboarding = useCallback(
    async (prefs: {
      fullName: string;
      preferredSports: string[];
      skillLevel: string;
      preferredArea?: string;
      availability?: string;
      avatarUrl?: string;
    }) => {
      const cleanCity = prefs.preferredArea
        ? prefs.preferredArea.replace(/\s*\(Pilot Area\)/i, '').trim()
        : (userProfile.city || 'Naga City');
      const formattedSports = prefs.preferredSports.map((s) => s.charAt(0).toUpperCase() + s.slice(1));
      const cleanSkill = formatSkillTier(prefs.skillLevel);
      const cleanAvailability = prefs.availability || 'Weekday Evenings & Weekends';

      const storedId = typeof window !== 'undefined' ? (localStorage.getItem('sportsync_user_id') || '') : '';
      const storedEmail = typeof window !== 'undefined' ? (localStorage.getItem('sportsync_user_email') || '') : '';
      const storedName = typeof window !== 'undefined' ? (localStorage.getItem('sportsync_user_name') || '') : '';
      const storedRole = typeof window !== 'undefined' ? (localStorage.getItem('sportsync_user_role') || '') : '';

      const resolvedId = (store.currentUser.id && store.currentUser.id !== 'usr_guest_01')
        ? store.currentUser.id
        : ((userProfile.id && userProfile.id !== 'usr_guest_01')
            ? userProfile.id
            : (storedId && storedId !== 'usr_guest_01' ? storedId : ''));
      const resolvedEmail = store.currentUser.email || (userProfile as any).email || storedEmail || '';
      const resolvedName = (prefs.fullName && !['Guest', 'Guest Player'].includes(prefs.fullName.trim()))
        ? prefs.fullName.trim()
        : ((userProfile.name && !['Guest', 'Guest Player'].includes(userProfile.name.trim()))
            ? userProfile.name
            : ((store.currentUser.full_name && !['Guest', 'Guest Player'].includes(store.currentUser.full_name.trim()))
                ? store.currentUser.full_name
                : (storedName || (resolvedEmail ? resolvedEmail.split('@')[0] : 'Player'))));
      const cleanHandle = (resolvedName.split(' ')[0] || (resolvedEmail ? resolvedEmail.split('@')[0] : 'player'))
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '') || 'player';
      const resolvedUsername = (userProfile.username && userProfile.username !== '@guest')
        ? userProfile.username
        : `@${cleanHandle}`;
      const resolvedRole = (store.currentUser.role && store.currentUser.id !== 'usr_guest_01')
        ? store.currentUser.role
        : ((userProfile as any).role || storedRole || 'player');

      setUserProfile((prev: any) => ({
        ...prev,
        id: resolvedId || prev.id,
        email: resolvedEmail || prev.email,
        role: resolvedRole,
        name: resolvedName,
        username: resolvedUsername,
        city: cleanCity,
        primarySport: (prefs.preferredSports[0] || 'football').toLowerCase(),
        preferredSports: formattedSports,
        skillLevel: cleanSkill,
        availability: cleanAvailability,
        onboardingCompleted: true,
        isGuest: false,
      }));

      const mappedSports: DbSportType[] = prefs.preferredSports.map((s) => {
        const norm = s.toLowerCase();
        if (norm.includes('foot') || norm.includes('soccer')) return 'football';
        if (norm.includes('basket')) return 'basketball';
        if (norm.includes('badminton')) return 'badminton';
        if (norm.includes('volley')) return 'volleyball';
        if (norm.includes('tennis') && !norm.includes('table')) return 'tennis';
        if (norm.includes('table')) return 'table_tennis';
        if (norm.includes('padel')) return 'padel';
        if (norm.includes('billiards') || norm.includes('pool')) return 'billiards';
        if (norm.includes('darts')) return 'darts';
        if (norm.includes('pickle')) return 'pickleball';
        return 'football';
      });

      const primarySport: DbSportType = mappedSports[0] || 'football';
      const skillLevelMap: Record<string, SkillLevel> = {
        beginner: 'beginner',
        casual: 'intermediate',
        intermediate: 'intermediate',
        competitive: 'advanced',
        advanced: 'advanced',
      };
      const mappedSkill: SkillLevel = skillLevelMap[cleanSkill.toLowerCase()] || 'beginner';

      if (typeof window !== 'undefined') {
        localStorage.removeItem('sportsync_logged_out');
        localStorage.removeItem('sportsync_guest');
        localStorage.removeItem('sportsync_pending_onboarding');
        sessionStorage.removeItem('sportsync_just_registered');
        localStorage.removeItem('sportsync_skipped_onboarding');
        if (resolvedId) localStorage.setItem('sportsync_user_id', resolvedId);
        if (resolvedEmail) localStorage.setItem('sportsync_user_email', resolvedEmail);
        if (resolvedName) localStorage.setItem('sportsync_user_name', resolvedName);
        if (resolvedRole) localStorage.setItem('sportsync_user_role', resolvedRole);
        localStorage.setItem('sportsync_user_city', cleanCity);
        localStorage.setItem('sportsync_user_location', cleanCity);
        localStorage.setItem('sportsync_user_skill', cleanSkill.toLowerCase());
        localStorage.setItem('sportsync_user_availability', cleanAvailability);
        localStorage.setItem('sportsync_onboarding_completed', 'true');
        localStorage.setItem('matchi_onboarding_completed', 'true');

        const saved = localStorage.getItem('sportsync_user_profile') || localStorage.getItem('sideline_user_profile');
        let parsed: any = {};
        if (saved) {
          try { parsed = JSON.parse(saved); } catch {}
        }
        const updatedProfile = {
          ...parsed,
          id: resolvedId || parsed.id,
          email: resolvedEmail || parsed.email,
          role: resolvedRole,
          name: resolvedName,
          username: resolvedUsername,
          city: cleanCity,
          preferredSports: formattedSports,
          primarySport: (prefs.preferredSports[0] || 'football').toLowerCase(),
          skillLevel: cleanSkill,
          availability: cleanAvailability,
          onboardingCompleted: true,
          isGuest: false,
        };
        localStorage.setItem('sportsync_user_profile', JSON.stringify(updatedProfile));
        localStorage.setItem('sideline_user_profile', JSON.stringify(updatedProfile));
        window.dispatchEvent(new CustomEvent('sportsync:profile-updated', { detail: { skillLevel: cleanSkill } }));
      }

      try {
        await updatePlayerProfile({
          fullName: resolvedName,
          nickname: resolvedName.split(' ')[0],
          avatarUrl: prefs.avatarUrl,
          primarySport,
          preferredSports: mappedSports,
          preferredFormat: 'doubles',
          skillLevel: mappedSkill,
          city: cleanCity,
        });
      } catch (err) {
        console.warn('Profile update warning:', err);
      }

      try {
        await store.completePlayerOnboarding({
          fullName: resolvedName,
          nickname: resolvedName.split(' ')[0],
          preferredSports: mappedSports,
          skillLevel: mappedSkill,
          city: cleanCity,
          preferredFormat: 'doubles',
          availability: cleanAvailability,
        });
      } catch (e) {
        console.warn('Store completePlayerOnboarding error:', e);
      }

      awardXp(150, 'completing profile onboarding', { applyStreakMultiplier: true });
    },
    [awardXp, store, userProfile]
  );

  return {
    store,
    userProfile,
    games: filterActiveGames(games, store.sessions),
    matches,
    setMatches,
    bookings,
    venues,
    courts: venues.flatMap((v) => v.courts || []),
    matchPolls,
    wagers,
    badges,
    leaderboardPlayers,
    celebrationState,
    closeCelebration,
    toggleFavoriteVenue,
    createCommunityGame,
    updateCommunityGame,
    deleteCommunityGame,
    isGameHost,
    joinCommunityGame,
    removeParticipantFromGame,
    toggleHostParticipation,
    leaveCommunityGame,
    addExternalGame,
    acceptGameInvitation,
    declineGameInvitation,
    syncSessionRoster,
    createReservation,
    confirmReservation,
    rejectReservation,
    cancelReservation,
    completeOnboarding,
    setAsGuest: () => {
      setUserProfile((prev: SportSyncUserProfile & { streakWeeks?: number; streakMultiplier?: number; predictionsCount?: number; predictionsWon?: number; city?: string }) => ({
        ...prev,
        name: 'Guest Player',
        username: '@guest',
        isGuest: true,
      }));
    },
    awardXp,
    placePredictionWager,
    resolveMatchPoll,
    claimBadge,
    logout: async () => {
      if (typeof window !== 'undefined') {
        localStorage.setItem('sportsync_logged_out', 'true');
        const authKeys = [
          'sportsync_user_id',
          'matchi_user_id',
          'sportsync_user_profile',
          'sideline_user_profile',
          'sportsync_user_role',
          'matchi_user_role',
          'sportsync_user_email',
          'sportsync_user_name',
          'matchi_user_name',
          'sportsync_user_nickname',
          'matchi_user_nickname',
          'sportsync_pending_onboarding',
          'sportsync_onboarding_completed',
          'matchi_onboarding_completed',
          'sportsync_auth_user',
          'sportsync_user_city',
          'sportsync_user_location',
          'sportsync_user_sports',
          'sportsync_user_skill',
          'sportsync_user_availability',
          'sportsync_facility_venue_id',
        ];
        authKeys.forEach((k) => localStorage.removeItem(k));

        try {
          const sbKeys: string[] = [];
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && (key.startsWith('sb-') || key.startsWith('supabase.'))) {
              sbKeys.push(key);
            }
          }
          sbKeys.forEach((k) => localStorage.removeItem(k));
          sessionStorage.clear();
        } catch {}

        try {
          await fetch('/api/auth/logout', { method: 'POST' });
        } catch {}
      }

      const supabase = getSupabaseClient();
      if (supabase) {
        try {
          await supabase.auth.signOut({ scope: 'global' });
        } catch (err) {
          console.warn('Sign out error:', err);
        }
      }

      resetNotificationCache();
      setUserProfile({
        ...INITIAL_USER_PROFILE,
        id: undefined,
        name: 'Guest Player',
        username: '@guest',
        isGuest: true,
        level: 1,
        xp: 0,
        matchesTotal: 0,
        wins: 0,
        onboardingCompleted: false,
      });
    },
  };
}

// Backward-compatible hook alias
export const useSidelineBridge = useSportSyncBridge;
