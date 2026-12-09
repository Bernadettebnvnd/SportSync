'use client';
/* eslint-disable react-hooks/set-state-in-effect */

import React from 'react';
import {
  Settings,
  Trophy,
  MapPin,
  Sparkles,
  LogOut,
  UserCheck,
  Crown,
  Edit2,
  X,
  Check,
  Loader2,
  Moon,
  Sun,
  Bell,
  Clock,
  Building2,
  ArrowRight,
} from 'lucide-react';
import { UserAvatar } from '../../illustrations/Avatars';
import { StatTile } from '../../design-system/components/StatTile';
import { SportIcon } from '../../illustrations/SportIcons';
import { APP_CONFIG } from '../../config/appConfig';
import { CommunityGame } from '../../mock/types';
import { useNotifications } from '../../lib/notifications';
import { formatSkillTier } from '../../lib/useSportSyncBridge';
import { isGameExpired } from '@/lib/utils/gameExpiration';

interface ProfileScreenProps {
  user?: {
    id?: string;
    email?: string;
    role?: string;
    name: string;
    username: string;
    avatarId: string;
    level: number;
    levelTitle: string;
    xp: number;
    xpNextLevel: number;
    streakWeeks?: number;
    matchesTotal?: number;
    wins?: number;
    city?: string;
    preferredSports?: string[];
    skillLevel?: string;
    availability?: string;
    isGuest?: boolean;
  };
  hostedGames?: CommunityGame[];
  isLightMode?: boolean;
  onToggleTheme?: () => void;
  onOpenNotifications?: () => void;
  onSelectGame?: (game: CommunityGame) => void;
  onOpenSettings: () => void;
  onOpenLeaderboard: () => void;
  onLogout?: () => void;
  onRequireAuth?: (title?: string, message?: string) => void;
  onUpdatePreferences?: (prefs: {
    city?: string;
    preferredSports?: string[];
    skillLevel?: string;
    availability?: string;
  }) => Promise<void> | void;
  onEditPreferences?: () => void;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  user,
  hostedGames = [],
  isLightMode = false,
  onToggleTheme,
  onOpenNotifications,
  onSelectGame,
  onOpenSettings,
  onOpenLeaderboard,
  onLogout,
  onRequireAuth,
  onUpdatePreferences,
  onEditPreferences,
}) => {
  const isLoggedOut = typeof window !== 'undefined' && localStorage.getItem('sportsync_logged_out') === 'true';
  const storedId = typeof window !== 'undefined' && !isLoggedOut ? (localStorage.getItem('sportsync_user_id') || '') : '';
  const storedEmail = typeof window !== 'undefined' && !isLoggedOut ? (localStorage.getItem('sportsync_user_email') || '') : '';
  const storedName = typeof window !== 'undefined' && !isLoggedOut ? (localStorage.getItem('sportsync_user_name') || '') : '';

  const resolvedId = (user?.id && user.id !== 'usr_guest_01')
    ? user.id
    : (storedId && storedId !== 'usr_guest_01' ? storedId : '');
  const resolvedEmail = user?.email || storedEmail;
  const hasAuthenticatedSession = !isLoggedOut && Boolean(resolvedId || resolvedEmail);
  const isGuest = !hasAuthenticatedSession && (!user?.id || user?.isGuest || user?.name === 'Guest' || user?.name === 'Guest Player');
  const isFacilityOwner =
    !isGuest &&
    (user?.role === 'venue_owner' ||
      user?.role === 'organizer' ||
      user?.role === 'facility_owner' ||
      (typeof window !== 'undefined' &&
        (localStorage.getItem('sportsync_user_role') === 'venue_owner' ||
          localStorage.getItem('sportsync_user_role') === 'organizer' ||
          localStorage.getItem('sportsync_user_role') === 'facility_owner')));
  const resolvedName = (user?.name && !['Guest', 'Guest Player'].includes(user.name))
    ? user.name
    : ((storedName && !['Guest', 'Guest Player'].includes(storedName))
        ? storedName
        : (resolvedEmail ? resolvedEmail.split('@')[0] : 'Player'));
  const displayName = isGuest ? 'Guest Player' : resolvedName;
  const cleanHandle = (resolvedName.split(' ')[0] || (resolvedEmail ? resolvedEmail.split('@')[0] : 'player'))
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '') || 'player';
  const username = isGuest
    ? '@guest'
    : ((user?.username && user.username !== '@guest') ? user.username : `@${cleanHandle}`);
  const { unreadCount } = useNotifications(
    !isGuest && (resolvedName || resolvedId || resolvedEmail)
      ? { id: resolvedId, name: resolvedName, email: resolvedEmail }
      : undefined
  );

  const userSkillProp = user?.skillLevel;

  // Local state for instant optimistic updates
  const getStoredSkill = React.useCallback(() => {
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('sportsync_user_skill');
      if (stored) return formatSkillTier(stored);
      const rawProf = localStorage.getItem('sportsync_user_profile') || localStorage.getItem('sideline_user_profile');
      if (rawProf) {
        try {
          const p = JSON.parse(rawProf);
          if (p.skillLevel) return formatSkillTier(p.skillLevel);
        } catch {}
      }
    }
    return userSkillProp ? formatSkillTier(userSkillProp) : 'Beginner';
  }, [userSkillProp]);

  const initialCity = user?.city && user.city !== 'Current Location' && user.city !== 'Metro Manila' ? user.city : 'Naga City';
  const initialAvailability = user?.availability || (typeof window !== 'undefined' ? localStorage.getItem('sportsync_user_availability') || 'Weekday Evenings & Weekends' : 'Weekday Evenings & Weekends');
  const [localCity, setLocalCity] = React.useState(initialCity);
  const [localSports, setLocalSports] = React.useState<string[]>(
    user?.preferredSports && user.preferredSports.length > 0 ? user.preferredSports : ['Football']
  );
  const [localSkill, setLocalSkill] = React.useState<string>(getStoredSkill);
  const [localAvailability, setLocalAvailability] = React.useState(initialAvailability);
  const [isEditModalOpen, setIsEditModalOpen] = React.useState(false);
  const [isSavingPrefs, setIsSavingPrefs] = React.useState(false);

  // Edit modal draft state
  const [draftCity, setDraftCity] = React.useState(initialCity);
  const [draftSports, setDraftSports] = React.useState<string[]>(
    user?.preferredSports && user.preferredSports.length > 0 ? user.preferredSports : ['Football']
  );
  const [draftSkill, setDraftSkill] = React.useState<string>(getStoredSkill);
  const [draftAvailability, setDraftAvailability] = React.useState(initialAvailability);

  // Listen to profile updates across storage and custom events
  React.useEffect(() => {
    const handleProfileUpdate = (e?: Event) => {
      const customEv = e as CustomEvent<{ skillLevel?: string }> | undefined;
      const newSkill = customEv?.detail?.skillLevel || getStoredSkill();
      if (newSkill) {
        const formatted = formatSkillTier(newSkill);
        setLocalSkill(formatted);
        setDraftSkill(formatted);
      }
    };

    window.addEventListener('sportsync:profile-updated', handleProfileUpdate);
    window.addEventListener('storage', handleProfileUpdate);
    return () => {
      window.removeEventListener('sportsync:profile-updated', handleProfileUpdate);
      window.removeEventListener('storage', handleProfileUpdate);
    };
  }, [getStoredSkill]);

  React.useEffect(() => {
    if (user?.city) {
      const clean = user.city !== 'Current Location' && user.city !== 'Metro Manila' ? user.city : 'Naga City';
      setLocalCity(clean);
      setDraftCity(clean);
    }
    if (user?.preferredSports && user.preferredSports.length > 0) {
      setLocalSports(user.preferredSports);
      setDraftSports(user.preferredSports);
    }
    const effectiveSkill = user?.skillLevel || getStoredSkill();
    if (effectiveSkill) {
      const formatted = formatSkillTier(effectiveSkill);
      setLocalSkill(formatted);
      setDraftSkill(formatted);
    }
    if (user?.availability) {
      setLocalAvailability(user.availability);
      setDraftAvailability(user.availability);
    }
  }, [user?.city, user?.preferredSports, user?.skillLevel, user?.availability, getStoredSkill]);

  const userCity = localCity && localCity !== 'Current Location' ? localCity : 'Naga City';
  const userSports = localSports.length > 0 ? localSports : ['Football'];
  const userSkill = localSkill || 'Beginner';

  const AVAILABLE_SPORTS = [
    'Football',
    'Basketball',
    'Badminton',
    'Volleyball',
    'Pickleball',
    'Tennis',
    'Billiards',
    'Darts',
    'Padel',
  ];

  const SKILL_LEVELS = ['Beginner', 'Intermediate', 'Advanced'];

  const AVAILABILITY_OPTIONS = [
    'Weekday Evenings & Weekends',
    'Weekday Mornings',
    'Weekend Afternoons',
    'Flexible / Anytime',
  ];

  const toggleDraftSport = (sport: string) => {
    if (draftSports.includes(sport)) {
      if (draftSports.length > 1) {
        setDraftSports(draftSports.filter((s) => s !== sport));
      }
    } else {
      setDraftSports([...draftSports, sport]);
    }
  };

  const handleSavePreferences = async () => {
    setIsSavingPrefs(true);
    const safeCity = draftCity && draftCity !== 'Current Location' ? draftCity : 'Naga City';
    const cleanSkill = formatSkillTier(draftSkill);
    const cleanAvail = draftAvailability || 'Weekday Evenings & Weekends';
    setLocalSports(draftSports);
    setLocalCity(safeCity);
    setLocalSkill(cleanSkill);
    setLocalAvailability(cleanAvail);

    if (typeof window !== 'undefined') {
      localStorage.setItem('sportsync_user_city', safeCity);
      localStorage.setItem('sportsync_user_location', safeCity);
      localStorage.setItem('sportsync_user_sports', JSON.stringify(draftSports.map((s) => s.toLowerCase())));
      localStorage.setItem('sportsync_user_skill', cleanSkill.toLowerCase());
      localStorage.setItem('sportsync_user_availability', cleanAvail);

      const saved = localStorage.getItem('sportsync_user_profile') || localStorage.getItem('sideline_user_profile');
      let parsed: Record<string, unknown> = {};
      if (saved) {
        try { parsed = JSON.parse(saved); } catch {}
      }
      const updatedProfile = {
        ...parsed,
        city: safeCity,
        preferredSports: draftSports,
        primarySport: (draftSports[0] || 'football').toLowerCase(),
        skillLevel: cleanSkill,
        availability: cleanAvail,
        onboardingCompleted: true,
      };
      localStorage.setItem('sportsync_user_profile', JSON.stringify(updatedProfile));
      localStorage.setItem('sideline_user_profile', JSON.stringify(updatedProfile));
      window.dispatchEvent(new CustomEvent('sportsync:profile-updated', { detail: { skillLevel: cleanSkill } }));
    }

    if (onUpdatePreferences) {
      await onUpdatePreferences({
        city: draftCity,
        preferredSports: draftSports,
        skillLevel: cleanSkill,
        availability: cleanAvail,
      });
    }

    setIsSavingPrefs(false);
    setIsEditModalOpen(false);
  };

  const uniqueHostedGames = React.useMemo(() => {
    const seen = new Set<string>();
    return hostedGames.filter((hg) => {
      if (!hg || !hg.id || seen.has(hg.id)) return false;
      if (isGameExpired(hg)) return false;
      seen.add(hg.id);
      return true;
    });
  }, [hostedGames]);

  return (
    <div className="w-full min-h-[100dvh] overflow-x-clip flex flex-col bg-[#0B0F0C] text-[#F4F7F0] pb-[calc(8.5rem+env(safe-area-inset-bottom,0px))] select-none">
      {/* 1. Header with Settings Gear */}
      <div className="px-4 pt-3.5 pb-2 flex items-center justify-between gap-2 min-w-0 shrink-0">
        <h1 className="font-display font-black text-xl tracking-tight text-[#F4F7F0] min-w-0 truncate">
          Player Profile
        </h1>

        <div className="flex items-center gap-1.5 shrink-0">
          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-[#F4F7F0] flex items-center justify-center transition-colors press-scale"
              aria-label={isLightMode ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
              title={isLightMode ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
            >
              {isLightMode ? (
                <Moon className="w-4 h-4 text-[#0F1612]" />
              ) : (
                <Sun className="w-4 h-4 text-[#C8FF2E]" />
              )}
            </button>
          )}

          {onOpenNotifications && (
            <button
              type="button"
              onClick={onOpenNotifications}
              className="relative w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-[#F4F7F0] flex items-center justify-center transition-colors press-scale"
              aria-label="View notifications"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#C8FF2E] text-[#0B0F0C] font-display font-black text-[9px] flex items-center justify-center shadow-[0_0_8px_#C8FF2E]">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          )}

          <button
            onClick={onOpenSettings}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
            aria-label="Settings"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="px-4 pt-1 space-y-4 min-w-0">
        {/* 2. Hero Avatar & Player Information */}
        <div className="p-4 rounded-3xl bg-[#0F2A22] border border-white/10 relative overflow-hidden flex flex-col gap-3 shadow-xl min-w-0">
          {/* Subtle accent glow in top corner */}
          <div className="absolute -top-12 -right-12 w-28 h-28 bg-[#C8FF2E]/10 rounded-full blur-2xl pointer-events-none" />

          {/* Top Row: Avatar + Name on left, Location Badge on right */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 min-w-0 relative z-10">
            <div className="flex items-center gap-3.5 min-w-0 flex-1 basis-[210px]">
              <UserAvatar name={displayName} size={56} className="shrink-0" />
              <div className="min-w-0 flex-1">
                <h2 className="font-display font-black text-lg text-[#F4F7F0] line-clamp-2 break-words leading-snug">
                  {displayName}
                </h2>
                <span className="text-xs text-[#A5B0A6] block truncate mt-0.5">
                  {username}
                </span>
              </div>
            </div>

            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#141A15] border border-white/10 text-[#F4F7F0] text-xs font-medium whitespace-nowrap shrink-0 shadow-xs">
              <MapPin className="w-3.5 h-3.5 text-[#C8FF2E] shrink-0" />
              <span>{userCity}</span>
            </span>
          </div>
        </div>

        {/* 3. Performance Stats (Participation History) */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-2 px-1 min-w-0">
            <h3 className="font-display font-bold text-xs uppercase tracking-wider text-[#A5B0A6] leading-snug min-w-0">
              Career Participation
            </h3>
            <button
              onClick={onOpenLeaderboard}
              className="min-h-[44px] px-2 -my-2 -mr-2 rounded-xl text-xs text-[#C8FF2E] font-semibold inline-flex items-center gap-1 press-scale hover:underline shrink-0"
            >
              <Trophy className="w-3.5 h-3.5 shrink-0" />
              <span>Leaderboard</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 items-stretch min-w-0">
            <StatTile
              value={isGuest ? 0 : user?.matchesTotal || 0}
              label="Matches Played"
              trend={isGuest ? 'Guest' : `${user?.matchesTotal || 0} rec.`}
              className="!h-auto h-full min-h-[104px] min-w-0 p-2.5 sm:p-3 [&>div:first-child]:flex-col [&>div:first-child]:items-start [&>div:first-child]:gap-1.5 [&>div:first-child]:min-w-0 [&>div:first-child>span:first-child]:whitespace-normal [&>div:first-child>span:first-child]:overflow-visible [&>div:first-child>span:first-child]:text-clip [&>div:first-child>span:first-child]:leading-tight [&>div:first-child>span:first-child]:break-words [&>div:first-child>span:nth-child(2)]:max-w-full [&>div:first-child>span:nth-child(2)]:whitespace-normal [&>div:first-child>span:nth-child(2)]:overflow-visible [&>div:first-child>span:nth-child(2)]:text-clip [&>div:first-child>span:nth-child(2)]:leading-tight [&>div:last-child]:mt-auto [&>div:last-child]:pt-2 [&>div:last-child]:min-w-0 [&>div:last-child>span]:whitespace-normal [&>div:last-child>span]:overflow-visible [&>div:last-child>span]:text-clip [&>div:last-child>span]:break-words [&>div:last-child>span]:leading-tight"
            />
            <StatTile
              value={isGuest ? 0 : user?.wins || 0}
              label="Matches Won"
              trend={
                user?.matchesTotal && user.matchesTotal > 0
                  ? `${Math.round(((user.wins || 0) / user.matchesTotal) * 100)}% Win`
                  : '0% Wins'
              }
              className="!h-auto h-full min-h-[104px] min-w-0 p-2.5 sm:p-3 [&>div:first-child]:flex-col [&>div:first-child]:items-start [&>div:first-child]:gap-1.5 [&>div:first-child]:min-w-0 [&>div:first-child>span:first-child]:whitespace-normal [&>div:first-child>span:first-child]:overflow-visible [&>div:first-child>span:first-child]:text-clip [&>div:first-child>span:first-child]:leading-tight [&>div:first-child>span:first-child]:break-words [&>div:first-child>span:nth-child(2)]:max-w-full [&>div:first-child>span:nth-child(2)]:whitespace-normal [&>div:first-child>span:nth-child(2)]:overflow-visible [&>div:first-child>span:nth-child(2)]:text-clip [&>div:first-child>span:nth-child(2)]:leading-tight [&>div:last-child]:mt-auto [&>div:last-child]:pt-2 [&>div:last-child]:min-w-0 [&>div:last-child>span]:whitespace-normal [&>div:last-child>span]:overflow-visible [&>div:last-child>span]:text-clip [&>div:last-child>span]:break-words [&>div:last-child>span]:leading-tight"
            />
            <StatTile
              value={userSkill}
              label="Skill Tier"
              trend="Verified"
              className="!h-auto h-full min-h-[104px] min-w-0 p-2.5 sm:p-3 [&>div:first-child]:flex-col [&>div:first-child]:items-start [&>div:first-child]:gap-1.5 [&>div:first-child]:min-w-0 [&>div:first-child>span:first-child]:whitespace-normal [&>div:first-child>span:first-child]:overflow-visible [&>div:first-child>span:first-child]:text-clip [&>div:first-child>span:first-child]:leading-tight [&>div:first-child>span:first-child]:break-words [&>div:first-child>span:nth-child(2)]:max-w-full [&>div:first-child>span:nth-child(2)]:whitespace-normal [&>div:first-child>span:nth-child(2)]:overflow-visible [&>div:first-child>span:nth-child(2)]:text-clip [&>div:first-child>span:nth-child(2)]:leading-tight [&>div:last-child]:mt-auto [&>div:last-child]:pt-2 [&>div:last-child]:min-w-0 [&>div:last-child>span]:text-[12px] sm:[&>div:last-child>span]:text-sm [&>div:last-child>span]:whitespace-normal [&>div:last-child>span]:overflow-visible [&>div:last-child>span]:text-clip [&>div:last-child>span]:break-words [&>div:last-child>span]:leading-tight"
            />
          </div>
        </div>

        {/* 4. Preferred Sports */}
        <div className="p-3.5 rounded-2xl bg-[#141A15] border border-white/5 space-y-2.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-w-0">
            <span className="text-[10px] uppercase font-bold text-[#A5B0A6] tracking-wider block min-w-0">
              Preferred Sports
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[10px] text-[#A5B0A6] whitespace-nowrap">
                {userSports.length} active
              </span>
              <button
                type="button"
                onClick={() => onEditPreferences ? onEditPreferences() : setIsEditModalOpen(true)}
                className="min-h-[44px] min-w-[44px] px-2 -my-2 -mr-2 rounded-xl text-[11px] font-bold text-[#C8FF2E] hover:underline inline-flex items-center justify-center gap-1 press-scale shrink-0"
              >
                <Edit2 className="w-3 h-3 shrink-0" />
                <span>Edit</span>
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap pt-0.5 min-w-0">
            {userSports.map((sport) => (
              <div
                key={sport}
                className="inline-flex items-center gap-1.5 min-h-[32px] px-3 py-1 rounded-full bg-[#1C241E] border border-white/5 text-xs font-semibold text-[#F4F7F0] max-w-full"
              >
                <SportIcon sport={sport} size={13} color="#C8FF2E" />
                <span className="truncate">{sport}</span>
              </div>
            ))}
          </div>
        </div>

        {/* 5. Hosted Games (Host Management Overview) */}
        {uniqueHostedGames.length > 0 && (
          <div className="p-3.5 rounded-2xl bg-[#141A15] border border-[#C8FF2E]/30 space-y-2.5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-w-0">
              <span className="text-[10px] uppercase font-bold text-[#C8FF2E] tracking-wider flex items-center gap-1.5 min-w-0">
                <Crown className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Hosted Games ({uniqueHostedGames.length})</span>
              </span>
              <span className="text-[10px] text-[#A5B0A6] shrink-0">Host Management</span>
            </div>
            <div className="space-y-2">
              {uniqueHostedGames.map((hg) => (
                <div
                  key={hg.id}
                  onClick={() => onSelectGame?.(hg)}
                  className="min-h-[52px] p-3 rounded-xl bg-[#1C241E] hover:bg-[#253028] border border-white/5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 cursor-pointer transition-all press-scale min-w-0"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-bold text-xs text-[#F4F7F0] block truncate">{hg.title}</span>
                    <span className="text-[10px] text-[#A5B0A6] block truncate">
                      {hg.sport} • {hg.date} • {hg.spotsTotal === null ? `${hg.spotsJoined} joined · Open to all` : `${hg.spotsJoined}/${hg.spotsTotal} spots`}
                    </span>
                  </div>
                  <span className="text-[10px] px-2.5 py-1 rounded-full bg-[#C8FF2E]/15 text-[#C8FF2E] font-bold border border-[#C8FF2E]/30 shrink-0 whitespace-nowrap">
                    Manage / Delete &rarr;
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 6. Location Preferences & Playing Area */}
        <div className="p-3.5 rounded-2xl bg-[#141A15] border border-white/5 space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-w-0">
            <span className="text-[10px] uppercase font-bold text-[#A5B0A6] tracking-wider block min-w-0">
              Home Court Region
            </span>
            <button
              type="button"
              onClick={() => onEditPreferences ? onEditPreferences() : setIsEditModalOpen(true)}
              className="min-h-[44px] min-w-[44px] px-2 -my-2 -mr-2 rounded-xl text-[11px] font-bold text-[#C8FF2E] hover:underline inline-flex items-center justify-center gap-1 press-scale shrink-0"
            >
              <Edit2 className="w-3 h-3 shrink-0" />
              <span>Change</span>
            </button>
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F4F7F0] min-w-0">
            <MapPin className="w-3.5 h-3.5 text-[#C8FF2E] shrink-0" />
            <span className="min-w-0 break-words">{userCity}</span>
          </div>
          <p className="text-[11px] text-[#A5B0A6] leading-relaxed">
            Matches and court searches default to this area.
          </p>
        </div>

        {/* 7. General Availability */}
        <div className="p-3.5 rounded-2xl bg-[#141A15] border border-white/5 space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-w-0">
            <span className="text-[10px] uppercase font-bold text-[#A5B0A6] tracking-wider block min-w-0">
              General Availability
            </span>
            <button
              type="button"
              onClick={() => onEditPreferences ? onEditPreferences() : setIsEditModalOpen(true)}
              className="min-h-[44px] min-w-[44px] px-2 -my-2 -mr-2 rounded-xl text-[11px] font-bold text-[#C8FF2E] hover:underline inline-flex items-center justify-center gap-1 press-scale shrink-0"
            >
              <Edit2 className="w-3 h-3 shrink-0" />
              <span>Change</span>
            </button>
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F4F7F0] min-w-0">
            <Clock className="w-3.5 h-3.5 text-[#C8FF2E] shrink-0" />
            <span className="min-w-0 break-words">{localAvailability}</span>
          </div>
          <p className="text-[11px] text-[#A5B0A6] leading-relaxed">
            Court reservations, pickup games, and matchmaking align to this time window.
          </p>
        </div>

        {/* 7. General Settings */}
        <div className="space-y-2.5 pt-3 min-w-0">
          <div className="px-1">
            <h3 className="font-display font-bold text-xs uppercase tracking-wider text-[#A5B0A6] leading-snug">
              General Settings
            </h3>
            <p className="text-[11px] text-[#A5B0A6]/70 mt-0.5">
              Application-level preferences and appearance
            </p>
          </div>

          {/* Theme Preference Switch Card */}
          {onToggleTheme && (
            <div className="p-4 rounded-2xl bg-[#141A15] border border-white/5 flex items-center justify-between gap-3 shadow-sm min-w-0">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-10 h-10 rounded-xl bg-[#1C241E] flex items-center justify-center text-[#C8FF2E] shrink-0">
                  {isLightMode ? <Sun className="w-5 h-5 text-[#E29B24]" /> : <Moon className="w-5 h-5 text-[#C8FF2E]" />}
                </div>
                <div className="min-w-0 flex-1">
                  <span className="text-sm font-bold text-[#F4F7F0] block leading-tight truncate">
                    Light
                  </span>
                  <span className="text-[11px] text-[#A5B0A6] block truncate">
                    {isLightMode ? 'Light mode enabled' : 'Dark mode active'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={isLightMode}
                onClick={onToggleTheme}
                aria-label="Toggle Light mode"
                className="min-w-[48px] min-h-[44px] inline-flex items-center justify-center shrink-0 cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8FF2E] press-scale"
              >
                <span
                  className={`relative inline-flex h-7 w-12 items-center rounded-full border transition-colors duration-200 ease-in-out ${
                    isLightMode
                      ? 'bg-[#C8FF2E] border-[#4D7C0F]/40'
                      : 'bg-[#263028] border-white/20'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full shadow-md transition-transform duration-200 ease-in-out ${
                      isLightMode ? 'translate-x-6 bg-[#0F1612]' : 'translate-x-1 bg-[#F4F7F0]'
                    }`}
                  />
                </span>
              </button>
            </div>
          )}
        </div>

        {/* 8. Account Settings */}
        <div className="space-y-2.5 pt-3 pb-4 min-w-0">
          <div className="px-1">
            <h3 className="font-display font-bold text-xs uppercase tracking-wider text-[#A5B0A6] leading-snug">
              Account Settings
            </h3>
            <p className="text-[11px] text-[#A5B0A6]/70 mt-0.5">
              Personal information, privacy, and account security
            </p>
          </div>

          <div className="space-y-2.5 min-w-0">
            {isFacilityOwner && (
              <a
                href="/organizer"
                className="w-full min-h-[50px] px-4 py-3 rounded-2xl bg-[#C8FF2E] text-[#0B0F0C] hover:bg-[#b8f022] flex items-center justify-between gap-3 text-xs font-black transition-all shadow-[0_0_20px_rgba(200,255,46,0.3)] press-scale"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Building2 className="w-4 h-4 text-[#0B0F0C] shrink-0" />
                  <span className="min-w-0 break-words">Switch to Facility Portal</span>
                </div>
                <ArrowRight className="w-4 h-4 text-[#0B0F0C] shrink-0" />
              </a>
            )}

            {isGuest && onRequireAuth && (
              <button
                type="button"
                onClick={() => onRequireAuth('Join SportSync', 'Create an account to track your matches, reserve courts, and unlock all features.')}
                className="w-full min-h-[44px] h-auto px-4 py-2.5 rounded-2xl bg-[#C8FF2E] text-[#0B0F0C] hover:bg-[#d4ff52] flex items-center justify-center gap-2 text-xs font-bold transition-all shadow-[0_4px_16px_rgba(200,255,46,0.25)]"
              >
                <UserCheck className="w-4 h-4 shrink-0" />
                <span className="min-w-0 break-words text-center">Create Account or Sign In</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onEditPreferences ? onEditPreferences() : setIsEditModalOpen(true)}
              className="w-full min-h-[44px] h-auto px-4 py-2.5 rounded-2xl bg-[#141A15] text-[#C8FF2E] hover:bg-[#1C241E] border border-[#C8FF2E]/30 flex items-center justify-center gap-2 text-xs font-bold transition-all press-scale shadow-[0_0_14px_rgba(200,255,46,0.12)]"
            >
              <Sparkles className="w-4 h-4 text-[#C8FF2E] shrink-0" />
              <span className="min-w-0 break-words text-center">Edit Playing Preferences (Sports &amp; City)</span>
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className="w-full min-h-[44px] h-auto px-4 py-2.5 rounded-2xl bg-[#141A15] text-[#F4F7F0] hover:bg-[#1C241E] border border-white/10 flex items-center justify-center gap-2 text-xs font-bold transition-colors"
            >
              <Settings className="w-4 h-4 text-[#A5B0A6] shrink-0" />
              <span className="min-w-0 break-words text-center">System &amp; Regional Settings</span>
            </button>

            {!isGuest && onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="w-full min-h-[44px] h-auto px-4 py-2.5 rounded-2xl bg-[#1C241E] text-[#FF5C5C] hover:bg-[#FF5C5C]/10 border border-[#FF5C5C]/20 flex items-center justify-center gap-2 text-xs font-bold transition-colors"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span className="min-w-0 break-words text-center">Sign Out of {APP_CONFIG.appName}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Quick Edit Preferences Modal */}
      {isEditModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-md rounded-3xl bg-[#141A15] border border-white/10 p-4 sm:p-5 space-y-4 max-h-[90dvh] overflow-y-auto no-scrollbar shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-4 h-4 text-[#C8FF2E] shrink-0" />
                <h3 className="font-display font-black text-base text-[#F4F7F0] truncate">
                  Edit Playing Preferences
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 1. Preferred Sports */}
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-[#A5B0A6] uppercase tracking-wider block">
                Preferred Sports ({draftSports.length} selected)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {AVAILABLE_SPORTS.map((sport) => {
                  const isSelected = draftSports.includes(sport);
                  return (
                    <button
                      key={sport}
                      type="button"
                      onClick={() => toggleDraftSport(sport)}
                      className={`min-h-[44px] p-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between transition-all ${
                        isSelected
                          ? 'bg-[#1C241E] border-[#C8FF2E] text-[#C8FF2E] shadow-[0_0_10px_rgba(200,255,46,0.2)]'
                          : 'bg-[#0B0F0C] border-white/10 text-[#A5B0A6] hover:text-[#F4F7F0]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <SportIcon sport={sport} size={14} color={isSelected ? '#C8FF2E' : '#A5B0A6'} />
                        <span className="truncate">{sport}</span>
                      </div>
                      {isSelected && <Check className="w-3 h-3 text-[#C8FF2E] shrink-0 ml-1" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Home Court Region / City */}
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-[#A5B0A6] uppercase tracking-wider block">
                Home Court Region (Pilot Market)
              </label>
              <div className="p-3 rounded-2xl bg-[#0B0F0C] border border-[#C8FF2E]/40 flex items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="w-4 h-4 text-[#C8FF2E] shrink-0" />
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-[#F4F7F0] block truncate">Naga City</span>
                    <span className="text-[10px] text-[#A5B0A6] block truncate">Camarines Sur, Bicol</span>
                  </div>
                </div>
                <span className="text-[9px] px-2 py-0.5 rounded-full bg-[#C8FF2E]/15 text-[#C8FF2E] border border-[#C8FF2E]/30 font-bold shrink-0">
                  Pilot Hub
                </span>
              </div>
            </div>

            {/* 3. Skill Level */}
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-[#A5B0A6] uppercase tracking-wider block">
                Skill Tier
              </label>
              <div className="grid grid-cols-3 gap-2">
                {SKILL_LEVELS.map((lvl) => {
                  const isSelected = draftSkill === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setDraftSkill(lvl)}
                      className={`min-h-[44px] p-2 rounded-xl border text-xs font-semibold text-center transition-all ${
                        isSelected
                          ? 'bg-[#1C241E] border-[#C8FF2E] text-[#C8FF2E]'
                          : 'bg-[#0B0F0C] border-white/10 text-[#A5B0A6]'
                      }`}
                    >
                      {lvl}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4. General Availability */}
            <div className="space-y-2">
              <label className="text-[11px] font-bold text-[#A5B0A6] uppercase tracking-wider block">
                General Availability
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {AVAILABILITY_OPTIONS.map((opt) => {
                  const isSelected = draftAvailability === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setDraftAvailability(opt)}
                      className={`min-h-[44px] p-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between text-left transition-all ${
                        isSelected
                          ? 'bg-[#1C241E] border-[#C8FF2E] text-[#C8FF2E] shadow-[0_0_10px_rgba(200,255,46,0.2)]'
                          : 'bg-[#0B0F0C] border-white/10 text-[#A5B0A6] hover:text-[#F4F7F0]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Clock className="w-3 h-3 text-[#C8FF2E] shrink-0" />
                        <span className="truncate">{opt}</span>
                      </div>
                      {isSelected && <Check className="w-3 h-3 text-[#C8FF2E] shrink-0 ml-1" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Modal Actions */}
            <div className="pt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-[#1C241E] text-xs font-semibold text-[#A5B0A6] hover:text-white transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSavingPrefs}
                onClick={handleSavePreferences}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-[#C8FF2E] text-xs font-bold text-[#0B0F0C] hover:bg-[#d4ff52] transition-colors flex items-center justify-center gap-1.5 shadow-[0_0_14px_rgba(200,255,46,0.3)]"
              >
                {isSavingPrefs ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <span>Save Preferences</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
