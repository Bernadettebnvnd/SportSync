'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  ArrowLeft,
  Calendar,
  Clock,
  MapPin,
  Users,
  Lock,
  CheckCircle2,
  AlertCircle,
  X,
  Shield,
  Sparkles,
  Share2,
  Crown,
} from 'lucide-react';
import { Button } from '../../design-system/components/Button';
import { UserAvatar } from '../../illustrations/Avatars';
import { CommunityGame } from '../../mock/types';
import { APP_CONFIG } from '../../config/appConfig';
import { shareMatch, copyToClipboard } from '../../lib/shareUtils';
import { formatTimeRange12h } from '@/lib/datetime';
import { useMatchiStore } from '@/lib/store';
import { FacilityInfoCard } from '@/components/venues/FacilityInfoCard';

interface InvitationLandingScreenProps {
  inviteCode: string;
  game: CommunityGame | null;
  isLoading?: boolean;
  isError?: boolean;
  errorMessage?: string;
  currentUserName?: string;
  currentUserId?: string;
  isAuthenticated?: boolean;
  onAccept: () => Promise<void> | void;
  onDecline: () => void;
  onRequireAuth: (actionName: string, message: string, pendingAction?: () => void) => boolean;
  onGoHome: () => void;
  onClose?: () => void;
  onBack?: () => void;
  onOpenMatch: (game: CommunityGame) => void;
  isHost?: boolean;
  onSyncInvitation?: (code: string) => void;
}

export const InvitationLandingScreen: React.FC<InvitationLandingScreenProps> = ({
  inviteCode,
  game,
  isLoading = false,
  isError = false,
  errorMessage,
  currentUserName,
  currentUserId,
  isAuthenticated = false,
  onAccept,
  onDecline,
  onRequireAuth,
  onGoHome,
  onClose,
  onBack,
  onOpenMatch,
  isHost: customIsHost,
  onSyncInvitation,
}) => {
  const { venues: storeVenues } = useMatchiStore();
  const syncRef = React.useRef(onSyncInvitation);
  useEffect(() => {
    syncRef.current = onSyncInvitation;
  }, [onSyncInvitation]);

  useEffect(() => {
    if (inviteCode && syncRef.current) {
      const interval = setInterval(() => {
        syncRef.current?.(inviteCode);
      }, 5000);
      return () => clearInterval(interval);
    }
  }, [inviteCode]);
  const handleClose = onClose || onBack || onGoHome;
  const isHost = Boolean(
    customIsHost ||
    (game && (
      (currentUserId && game.hostId && game.hostId === currentUserId) ||
      (currentUserName && game.hostName && game.hostName.trim().toLowerCase() === currentUserName.trim().toLowerCase())
    ))
  );
  const [isAccepting, setIsAccepting] = useState(false);
  const [isDeclined, setIsDeclined] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleShare = async () => {
    if (!game) return;
    await shareMatch(game, (msg) => {
      setFeedback(msg);
      setTimeout(() => setFeedback(null), 3000);
    });
  };

  const isAlreadyMember = useMemo(() => {
    if (!game || !Array.isArray(game.members)) return false;
    const name = currentUserName?.trim().toLowerCase();
    const id = currentUserId;
    return game.members.some(
      (m) =>
        (name && m.name?.trim().toLowerCase() === name) ||
        (id && m.id && m.id === id)
    );
  }, [game, currentUserName, currentUserId]);

  const gameWithMeta = game as (CommunityGame & { deleted?: boolean }) | null;
  const isRosterFull = Boolean(game && game.spotsTotal !== null && game.spotsJoined >= game.spotsTotal);
  const isDeleted = Boolean(
    gameWithMeta?.status === 'cancelled' ||
    gameWithMeta?.deleted === true ||
    errorMessage?.toLowerCase().includes('no longer available') ||
    errorMessage?.toLowerCase().includes('deleted') ||
    errorMessage?.toLowerCase().includes('cancelled')
  );

  const isEnded = Boolean(
    gameWithMeta?.status === 'completed' ||
    gameWithMeta?.status === 'ended' ||
    errorMessage?.toLowerCase().includes('ended') ||
    errorMessage?.toLowerCase().includes('concluded')
  );

  const isExpiredOrRevoked = Boolean(
    gameWithMeta?.invitationStatus === 'expired' ||
    gameWithMeta?.invitationStatus === 'revoked' ||
    gameWithMeta?.status === 'expired' ||
    gameWithMeta?.status === 'revoked' ||
    errorMessage?.toLowerCase().includes('no longer valid') ||
    errorMessage?.toLowerCase().includes('expired') ||
    errorMessage?.toLowerCase().includes('revoked')
  );

  const isNotFound = Boolean(
    (!game && !isLoading && !isDeleted && !isEnded && !isExpiredOrRevoked && Boolean(errorMessage)) ||
    errorMessage?.toLowerCase().includes('not found') ||
    errorMessage?.toLowerCase().includes('invalid')
  );

  const handleAcceptClick = async () => {
    setActionError(null);
    if (isHost && game) {
      onOpenMatch(game);
      return;
    }
    if (!isAuthenticated) {
      onRequireAuth(
        'Sign in to Accept Invitation',
        'Create an account or sign in to confirm your spot in this invite-only match.',
        async () => {
          setIsAccepting(true);
          try {
            await onAccept();
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to accept invitation';
            setActionError(msg);
          } finally {
            setIsAccepting(false);
          }
        }
      );
      return;
    }

    setIsAccepting(true);
    try {
      await onAccept();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to accept invitation';
      setActionError(msg);
    } finally {
      setIsAccepting(false);
    }
  };

  const handleDeclineClick = () => {
    setIsDeclined(true);
    onDecline();
  };

  if (isLoading) {
    return (
      <div className="w-full min-h-[540px] flex flex-col justify-between p-5 bg-[#0B0F0C] text-[#F4F7F0] select-none">
        <div className="flex items-center justify-between pb-3 border-b border-white/5">
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
            title="Back"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <span className="font-display font-bold text-xs uppercase tracking-wider text-[#A5B0A6]">
            Invitation
          </span>
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex flex-col items-center justify-center p-6 text-center space-y-4 my-auto">
        <div className="w-14 h-14 rounded-2xl bg-[#C8FF2E]/10 border border-[#C8FF2E]/30 text-[#C8FF2E] flex items-center justify-center animate-pulse shadow-[0_0_24px_rgba(200,255,46,0.2)]">
          <Lock className="w-6 h-6" />
        </div>
        <div>
          <h2 className="font-display font-bold text-base text-[#F4F7F0]">
            Loading Event Invitation
          </h2>
          <p className="text-xs text-[#A5B0A6] mt-1">
            Validating private access code: {inviteCode}
          </p>
        </div>
        </div>
        <div className="text-center text-[11px] text-[#6F7B71] pb-2">
          SportSync Naga City Private Matchmaking
        </div>
        <div className="hidden">
          <p>
          </p>
        </div>
      </div>
    );
  }

  if (isDeleted) {
    return (
      <div className="w-full min-h-[540px] flex flex-col justify-between p-5 bg-[#0B0F0C] text-[#F4F7F0] select-none">
        <div className="flex items-center justify-between pb-3 border-b border-white/5">
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <span className="font-display font-bold text-xs uppercase tracking-wider text-[#A5B0A6]">
            Invitation
          </span>
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 rounded-3xl bg-[#141A15] border border-white/10 text-center space-y-4 max-w-sm mx-auto my-auto">
          <div className="w-14 h-14 rounded-full bg-[#FF5C5C]/10 border border-[#FF5C5C]/20 text-[#FF5C5C] flex items-center justify-center mx-auto">
            <AlertCircle className="w-7 h-7" />
          </div>
          <div>
            <h2 className="font-display font-black text-xl text-[#F4F7F0]">
              Event No Longer Available
            </h2>
            <p className="text-xs text-[#A5B0A6] mt-1.5 leading-relaxed">
              This match was cancelled or deleted by the organizer.
            </p>
          </div>
          <div className="pt-2">
            <Button
              variant="primary"
              size="lg"
              className="w-full font-bold shadow-[0_0_24px_rgba(200,255,46,0.3)]"
              onClick={handleClose}
            >
              Back to Games
            </Button>
          </div>
        </div>

        <div className="text-center text-[11px] text-[#6F7B71] pb-2">
          SportSync Naga City Private Matchmaking
        </div>
      </div>
    );
  }

  if (isEnded) {
    return (
      <div className="w-full min-h-[540px] flex flex-col justify-between p-5 bg-[#0B0F0C] text-[#F4F7F0] select-none">
        <div className="flex items-center justify-between pb-3 border-b border-white/5">
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <span className="font-display font-bold text-xs uppercase tracking-wider text-[#A5B0A6]">
            Invitation
          </span>
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 rounded-3xl bg-[#141A15] border border-white/10 text-center space-y-4 max-w-sm mx-auto my-auto">
          <div className="w-14 h-14 rounded-full bg-[#1C241E] border border-white/15 text-[#A5B0A6] flex items-center justify-center mx-auto">
            <Clock className="w-7 h-7" />
          </div>
          <div>
            <h2 className="font-display font-black text-xl text-[#F4F7F0]">
              This Match Has Ended
            </h2>
            <p className="text-xs text-[#A5B0A6] mt-1.5 leading-relaxed">
              This event has already concluded. You can no longer join this match.
            </p>
          </div>
          <div className="pt-2">
            <Button
              variant="primary"
              size="lg"
              className="w-full font-bold shadow-[0_0_24px_rgba(200,255,46,0.3)]"
              onClick={handleClose}
            >
              Back to Games
            </Button>
          </div>
        </div>

        <div className="text-center text-[11px] text-[#6F7B71] pb-2">
          SportSync Naga City Private Matchmaking
        </div>
      </div>
    );
  }

  if (isExpiredOrRevoked) {
    return (
      <div className="w-full min-h-[540px] flex flex-col justify-between p-5 bg-[#0B0F0C] text-[#F4F7F0] select-none">
        <div className="flex items-center justify-between pb-3 border-b border-white/5">
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <span className="font-display font-bold text-xs uppercase tracking-wider text-[#A5B0A6]">
            Invitation
          </span>
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 rounded-3xl bg-[#141A15] border border-white/10 text-center space-y-4 max-w-sm mx-auto my-auto">
          <div className="w-14 h-14 rounded-full bg-[#FF5C5C]/10 border border-[#FF5C5C]/20 text-[#FF5C5C] flex items-center justify-center mx-auto">
            <AlertCircle className="w-7 h-7" />
          </div>
          <div>
            <h2 className="font-display font-black text-xl text-[#F4F7F0]">
              Invitation No Longer Valid
            </h2>
            <p className="text-xs text-[#A5B0A6] mt-1.5 leading-relaxed">
              This invitation link has expired or has been revoked by the organizer.
            </p>
          </div>
          <div className="pt-2">
            <Button
              variant="primary"
              size="lg"
              className="w-full font-bold shadow-[0_0_24px_rgba(200,255,46,0.3)]"
              onClick={handleClose}
            >
              Back to Games
            </Button>
          </div>
        </div>

        <div className="text-center text-[11px] text-[#6F7B71] pb-2">
          SportSync Naga City Private Matchmaking
        </div>
      </div>
    );
  }

  if (isNotFound) {
    return (
      <div className="w-full min-h-[540px] flex flex-col justify-between p-5 bg-[#0B0F0C] text-[#F4F7F0] select-none">
        <div className="flex items-center justify-between pb-3 border-b border-white/5">
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
            title="Back to games"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <span className="font-display font-bold text-xs uppercase tracking-wider text-[#A5B0A6]">
            Invitation
          </span>
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 rounded-3xl bg-[#141A15] border border-white/10 text-center space-y-4 max-w-sm mx-auto my-auto">
          <div className="w-14 h-14 rounded-full bg-[#FF5C5C]/10 border border-[#FF5C5C]/20 text-[#FF5C5C] flex items-center justify-center mx-auto">
            <AlertCircle className="w-7 h-7" />
          </div>
          <div>
            <h2 className="font-display font-black text-xl text-[#F4F7F0]">
              Invitation Not Found
            </h2>
            <p className="text-xs text-[#A5B0A6] mt-1.5 leading-relaxed">
              The invitation link is invalid or does not exist.
            </p>
          </div>
          <div className="pt-2">
            <Button
              variant="primary"
              size="lg"
              className="w-full font-bold shadow-[0_0_24px_rgba(200,255,46,0.3)]"
              onClick={handleClose}
            >
              Back to Games
            </Button>
          </div>
        </div>

        <div className="text-center text-[11px] text-[#6F7B71] pb-2">
          SportSync Naga City Private Matchmaking
        </div>
      </div>
    );
  }

  if (isDeclined) {
    return (
      <div className="w-full min-h-[540px] flex flex-col justify-between p-5 bg-[#0B0F0C] text-[#F4F7F0] select-none">
        <div className="flex items-center justify-between pb-3 border-b border-white/5">
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <span className="font-display font-bold text-xs uppercase tracking-wider text-[#A5B0A6]">
            Invitation
          </span>
          <button
            type="button"
            onClick={handleClose}
            className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 rounded-3xl bg-[#141A15] border border-white/10 text-center space-y-4 max-w-sm mx-auto my-auto">
          <div className="w-14 h-14 rounded-full bg-[#1C241E] text-[#A5B0A6] border border-white/10 flex items-center justify-center mx-auto">
            <X className="w-7 h-7" />
          </div>
          <div>
            <h2 className="font-display font-black text-xl text-[#F4F7F0]">
              Invitation Declined
            </h2>
            <p className="text-xs text-[#A5B0A6] mt-1.5 leading-relaxed">
              You have declined this invitation. You have not been added to the roster and no spot was reserved.
            </p>
          </div>
          <div className="pt-2 space-y-2">
            <Button
              variant="primary"
              size="lg"
              className="w-full font-bold shadow-[0_0_24px_rgba(200,255,46,0.3)]"
              onClick={handleClose}
            >
              Back to Games
            </Button>
          </div>
        </div>

        <div className="text-center text-[11px] text-[#6F7B71] pb-2">
          SportSync Naga City Private Matchmaking
        </div>
      </div>
    );
  }

  if (!game) {
    return null;
  }

  const spotsCount = Array.isArray(game.members) ? game.members.length : game.spotsJoined;
  const isUnlimited = game.spotsTotal === null;
  const spotsLeft = isUnlimited ? Infinity : Math.max(0, (game.spotsTotal as number) - spotsCount);
  const displayTime = formatTimeRange12h(game.time, game.endTime ?? game.endsAt ?? null);

  return (
    <div className="w-full flex flex-col bg-[#0B0F0C] text-[#F4F7F0] pb-28 select-none">
      <div className="px-5 pt-4 pb-3 flex items-center justify-between border-b border-white/5 shrink-0 bg-[#0B0F0C]">
        <button
          type="button"
          onClick={handleClose}
          className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
          title="Back to discovery"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>

        <div className="text-center">
          <span className="font-display font-black text-xs uppercase tracking-wider text-[#C8FF2E] block">
            Event Invitation
          </span>
          <span className="text-[10px] text-[#A5B0A6]">
            Private Match Preview
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleShare}
            title="Share invitation"
            aria-label="Share invitation"
            className="w-8 h-8 rounded-full bg-[#1C241E] text-[#C8FF2E] hover:bg-[#C8FF2E] hover:text-[#0B0F0C] flex items-center justify-center transition-all press-scale border border-white/10"
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleClose}
            title="Close invitation"
            aria-label="Close invitation"
            className="w-8 h-8 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-all press-scale border border-white/10"
          >
            <X className="w-3.5 h-3.5" />
          </button>
          <div className="px-2.5 py-1 rounded-full bg-[#141A15] border border-[#C8FF2E]/40 text-[#C8FF2E] text-[10px] font-bold flex items-center gap-1">
            {isHost ? (
              <>
                <Crown className="w-3 h-3 text-[#C8FF2E]" />
                <span>Host / Organizer</span>
              </>
            ) : (
              <>
                <Lock className="w-3 h-3 text-[#C8FF2E]" />
                <span>Invite Only</span>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="p-5 space-y-4">
        {feedback && (
          <div className="p-3 rounded-2xl bg-[#141A15] border border-white/10 text-xs font-semibold flex items-center gap-2 shadow-lg animate-in slide-in-from-top-2">
            <CheckCircle2 className="w-4 h-4 text-[#C8FF2E] shrink-0" />
            <span className="text-[#F4F7F0]">{feedback}</span>
          </div>
        )}
        {actionError && (
          <div className="p-3 rounded-2xl bg-[#FF5C5C]/10 border border-[#FF5C5C]/20 text-[#FF5C5C] text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{actionError}</span>
          </div>
        )}

        {isHost && (
          <div className="p-3.5 rounded-2xl bg-[#141A15] border border-[#C8FF2E]/40 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Crown className="w-5 h-5 text-[#C8FF2E] shrink-0" />
              <div>
                <span className="font-display font-bold text-xs text-[#F4F7F0] block">
                  You are the Match Organizer
                </span>
                <span className="text-[10px] text-[#A5B0A6]">
                  {isUnlimited
                    ? `${spotsCount} joined • Open to all`
                    : `${spotsCount} / ${game.spotsTotal} spots filled • ${spotsLeft} remaining`}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleShare}
              className="px-2.5 py-1 rounded-xl bg-[#1C241E] border border-[#C8FF2E]/30 text-[10px] font-bold text-[#C8FF2E] flex items-center gap-1 hover:bg-[#C8FF2E] hover:text-[#0B0F0C] transition-all press-scale"
            >
              <Share2 className="w-3 h-3" />
              <span>Share</span>
            </button>
          </div>
        )}

        {isAlreadyMember && !isHost && (
          <div className="p-3.5 rounded-2xl bg-[#141A15] border border-[#C8FF2E]/40 flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-[#C8FF2E] shrink-0" />
            <div>
              <span className="font-display font-bold text-xs text-[#F4F7F0] block">
                Joined • Spot Confirmed
              </span>
              <span className="text-[10px] text-[#A5B0A6]">
                You have already accepted this invitation and reserved your spot.
              </span>
            </div>
          </div>
        )}

        {isRosterFull && !isAlreadyMember && (
          <div className="p-3.5 rounded-2xl bg-[#141A15] border border-[#FF5C5C]/40 flex items-center gap-2.5">
            <Users className="w-5 h-5 text-[#FF5C5C] shrink-0" />
            <div>
              <span className="font-display font-bold text-xs text-[#F4F7F0] block">
                Match Roster Full
              </span>
              <span className="text-[10px] text-[#A5B0A6]">
                All {game.spotsTotal} spots for this private match have already been claimed.
              </span>
            </div>
          </div>
        )}

        <div className="p-5 rounded-3xl bg-[#141A15] border border-[#C8FF2E]/30 shadow-xl space-y-4">
          <div className="flex items-center justify-between">
            <span className="px-3 py-1 rounded-full bg-[#C8FF2E] text-[#0B0F0C] font-display font-black text-xs uppercase tracking-wider">
              {game.sport} • {game.format}
            </span>
            <span className="text-xs font-bold text-[#3DDC84]">
              {game.skillLevel}
            </span>
          </div>

          <div>
            <h1 className="font-display font-black text-xl sm:text-2xl text-[#F4F7F0] leading-tight">
              {game.title}
            </h1>
          </div>

          <div className="p-3 rounded-2xl bg-[#0B0F0C] border border-white/5 flex items-center gap-3">
            <UserAvatar id={game.hostAvatar} name={game.hostName} size={42} />
            <div className="flex-1 min-w-0">
              <span className="text-[10px] uppercase font-bold tracking-wider text-[#A5B0A6] block">
                Organizer
              </span>
              <span className="font-display font-bold text-sm text-[#F4F7F0] truncate block">
                {game.hostName}
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-[#1C241E] text-[10px] font-bold text-[#C8FF2E] border border-[#C8FF2E]/20">
              Host
            </span>
          </div>

          <div className="space-y-2 pt-1 border-t border-white/5 text-xs text-[#A5B0A6]">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#C8FF2E] shrink-0" />
              <span className="text-[#F4F7F0] font-medium">{game.date}</span>
            </div>
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#C8FF2E] shrink-0" />
              <span className="text-[#F4F7F0] font-medium">{displayTime}</span>
            </div>
            <div className="flex items-start gap-2">
              <MapPin className="w-4 h-4 text-[#C8FF2E] shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <span className="text-[#F4F7F0] font-medium block truncate">
                  {game.locationName}
                </span>
                {game.locationDetails && (
                  <span className="text-[11px] text-[#A5B0A6] block truncate">
                    {game.locationDetails}
                  </span>
                )}
                <span className="text-[11px] text-[#6F7B71]">
                  {game.distance}
                </span>
              </div>
            </div>

            {(() => {
              const matchedVenue =
                (game.venueId
                  ? storeVenues.find((v) => v.id === game.venueId)
                  : null) ||
                storeVenues.find(
                  (v) =>
                    v.name.trim().toLowerCase() ===
                    (game.locationName || '').trim().toLowerCase()
                ) ||
                null;

              if (!matchedVenue && !game.venueSummary) return null;
              return (
                <FacilityInfoCard
                  venue={matchedVenue}
                  venueSummary={game.venueSummary}
                  tone="dark"
                  className="mt-2"
                />
              );
            })()}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-white/5">
            <div className="p-3 rounded-2xl bg-[#0B0F0C] border border-white/5">
              <span className="text-[10px] text-[#A5B0A6] block uppercase tracking-wider font-semibold">
                Roster Status
              </span>
              <div className="font-display font-bold text-sm text-[#F4F7F0] mt-0.5">
                {isUnlimited ? `${spotsCount} joined` : `${spotsCount} / ${game.spotsTotal}`}
              </div>
              <span className="text-[10px] text-[#3DDC84]">
                {isUnlimited ? 'Open to all' : `${spotsLeft} spot${spotsLeft === 1 ? '' : 's'} open`}
              </span>
            </div>

            <div className="p-3 rounded-2xl bg-[#0B0F0C] border border-white/5">
              <span className="text-[10px] text-[#A5B0A6] block uppercase tracking-wider font-semibold">
                Player Fee
              </span>
              <div className="font-display font-bold text-sm text-[#C8FF2E] mt-0.5">
                {game.pricePerPlayer > 0 ? `${APP_CONFIG.currency}${game.pricePerPlayer}` : 'Free'}
              </div>
              <span className="text-[10px] text-[#6F7B71]">
                {game.pricePerPlayer > 0 ? 'Court cost split' : 'No venue fee'}
              </span>
            </div>
          </div>

          {game.notes && (
            <div className="p-3 rounded-2xl bg-[#0B0F0C] border border-white/5 space-y-1">
              <span className="text-[10px] font-bold text-[#C8FF2E] uppercase tracking-wider block">
                Host Instructions
              </span>
              <p className="text-xs text-[#A5B0A6] leading-relaxed">
                {game.notes}
              </p>
            </div>
          )}
        </div>

        {game.members && game.members.length > 0 && (
          <div className="p-4 rounded-3xl bg-[#141A15] border border-white/5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-sm text-[#F4F7F0]">
                  Player Lineup
                </h3>
                <span className="text-xs text-[#A5B0A6]">
                  {isUnlimited ? `${spotsCount} joined` : `${spotsCount} of ${game.spotsTotal} spots taken`}
                </span>
              </div>
              {isUnlimited ? (
                <span className="text-xs font-bold text-[#C8FF2E] bg-[#C8FF2E]/15 px-2.5 py-1 rounded-full border border-[#C8FF2E]/30">
                  Open to all
                </span>
              ) : (
                <span className="text-xs font-bold text-[#FF8FC7] bg-[#FF8FC7]/15 px-2.5 py-1 rounded-full border border-[#FF8FC7]/30">
                  {spotsLeft} spot{spotsLeft === 1 ? '' : 's'} left
                </span>
              )}
            </div>

            <div className="divide-y divide-white/5 pt-1">
              {game.members.map((member, idx) => {
                const isOrganizer = Boolean(

                  (game.hostId && member.id && member.id === game.hostId) ||
                  (game.hostName && member.name && member.name.trim().toLowerCase() === game.hostName.trim().toLowerCase())
                );
                return (
                  <div key={`${member.id || member.name}-${idx}`} className="py-2 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <UserAvatar id={member.avatar || 'alex'} name={member.name} size={32} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-xs text-[#F4F7F0] truncate block">
                            {member.name}
                          </span>
                          {isOrganizer && (
                            <span className="px-2 py-0.5 rounded-full bg-[#C8FF2E]/15 border border-[#C8FF2E]/30 text-[#C8FF2E] text-[10px] font-bold shrink-0">
                              Organizer
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-[#A5B0A6] block truncate">
                          {isOrganizer ? 'Match Host' : 'Confirmed Player'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="space-y-2.5 pt-2">
          {isHost ? (
            <Button
              variant="primary"
              size="lg"
              className="w-full font-display font-bold text-base shadow-[0_0_24px_rgba(200,255,46,0.3)] min-h-[48px]"
              onClick={() => onOpenMatch(game)}
            >
              Manage Match &amp; Lineup
            </Button>
          ) : isAlreadyMember ? (
            <Button
              variant="primary"
              size="lg"
              className="w-full font-display font-bold text-base shadow-[0_0_24px_rgba(200,255,46,0.3)] min-h-[48px]"
              onClick={() => onOpenMatch(game)}
            >
              Open Match Details &amp; Roster
            </Button>
          ) : isRosterFull ? (
            <Button
              variant="secondary"
              size="lg"
              className="w-full font-bold min-h-[48px]"
              onClick={handleClose}
            >
              Roster Full • Explore Public Games
            </Button>
          ) : (
            <>
              <Button
                variant="primary"
                size="lg"
                className="w-full font-display font-bold text-base shadow-[0_0_24px_rgba(200,255,46,0.3)] min-h-[48px]"
                onClick={handleAcceptClick}
                isLoading={isAccepting}
              >
                Accept Invitation
              </Button>
              <Button
                variant="secondary"
                size="lg"
                className="w-full text-xs font-semibold hover:border-white/20 min-h-[44px]"
                onClick={handleDeclineClick}
                disabled={isAccepting}
              >
                Decline
              </Button>
            </>
          )}

          <p className="text-center text-[10px] text-[#6F7B71] px-4 pt-1">
            {isHost
              ? 'You are managing this private match as the organizer.'
              : isAlreadyMember
              ? 'You have already confirmed your spot on this roster.'
              : 'Accepting reserves your roster spot in this private Naga City match.'}
          </p>
        </div>
      </div>
    </div>
  );
};

