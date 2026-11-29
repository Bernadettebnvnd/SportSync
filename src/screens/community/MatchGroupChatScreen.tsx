/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  ArrowLeft,
  Send,
  MapPin,
  Users,
  Share2,
  CheckCircle2,
  Crown,
  Check,
  MessageSquare,
  Calendar,
  Shield,
  ChevronRight,
  UserPlus,
  Lock,
  Loader2,
  AlertCircle,
  RotateCcw,
  History,
  Search,
  Copy,
  FileText,
  X,
  ArrowUpRight,
} from 'lucide-react';
import { ChatBubble, SystemMessage, ChatMessage } from '../../design-system/components/ChatBubble';
import {
  formatTimeRange12h,
  formatTime12h,
  formatChatHistoryDate,
  formatManilaDateShort,
} from '@/lib/datetime';
import { UserAvatar, AvatarId } from '../../illustrations/Avatars';
import { CommunityGame } from '../../mock/types';
import { shareMatch } from '../../lib/shareUtils';
import { useVisualViewportKeyboard } from '@/lib/hooks/useVisualViewportKeyboard';
import {
  fetchGameMessages,
  sendGameMessage,
  subscribeToGameChat,
  broadcastGameMessage,
  fetchGameParticipants,
  getAuthenticatedUserProfile,
  markGameChatAsRead,
  isUserAuthorizedForChat,
  GameParticipant,
  AuthenticatedProfile,
} from '../../lib/services/chat';

interface MatchGroupChatScreenProps {
  onBack: () => void;
  game?: CommunityGame | null;
  allGames?: CommunityGame[];
  currentUserName?: string;
  currentUserId?: string;
  currentUserAvatar?: AvatarId;
  onSelectGame?: (game: CommunityGame) => void;
  onOpenConversations?: () => void;
  onOpenMatchDetail?: () => void;
  onToast?: (msg: string, type?: 'success' | 'info' | 'alert') => void;
}

export const MatchGroupChatScreen: React.FC<MatchGroupChatScreenProps> = ({
  onBack,
  game,
  allGames = [],
  currentUserName = 'Player',
  currentUserId,
  currentUserAvatar = 'alex',
  onSelectGame,
  onOpenConversations,
  onOpenMatchDetail,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<'chat' | 'history' | 'roster'>('chat');
  const [inputText, setInputText] = useState('');
  const [feedback, setFeedback] = useState<{ message: string; tone: 'success' | 'error' } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const [isSending, setIsSending] = useState(false);

  // Authenticated profile loaded directly from Supabase
  const [authProfile, setAuthProfile] = useState<AuthenticatedProfile | null>(null);

  // Messages and participants loaded from Supabase
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState<boolean>(true);
  const [isRefreshingHistory, setIsRefreshingHistory] = useState<boolean>(false);
  const [hostParticipant, setHostParticipant] = useState<GameParticipant | null>(null);
  const [joinedPlayers, setJoinedPlayers] = useState<GameParticipant[]>([]);
  const [loadingParticipants, setLoadingParticipants] = useState<boolean>(true);

  // In-chat search and Chat History filter state
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatSearchQuery, setInChatSearchQuery] = useState('');
  const [historySearchQuery, setHistorySearchQuery] = useState('');
  const [historySenderFilter, setHistorySenderFilter] = useState<string>('all');
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);

  const chatLogRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const { isKeyboardOpen, viewportHeight } = useVisualViewportKeyboard();

  const showFeedback = useCallback((msg: string, tone: 'success' | 'error' = 'success') => {
    if (onToast) {
      onToast(msg, tone === 'error' ? 'alert' : 'success');
      return;
    }
    setFeedback({ message: msg, tone });
    setTimeout(() => setFeedback(null), 3500);
  }, [onToast]);

  // Scroll to bottom when new messages arrive or keyboard toggles
  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    if (chatLogRef.current) {
      chatLogRef.current.scrollTop = chatLogRef.current.scrollHeight;
    }
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior, block: 'end' });
    }
  }, []);

  // 1. Fetch authenticated user profile directly from Supabase
  useEffect(() => {
    let isMounted = true;
    getAuthenticatedUserProfile().then((profile) => {
      if (isMounted && profile) {
        setAuthProfile(profile);
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  // Compute effective user identity (prioritizing Supabase authenticated profile)
  const effectiveUserId = authProfile?.id || currentUserId;
  const effectiveUserName = authProfile?.name || currentUserName;
  const effectiveUserAvatar = authProfile?.avatar || currentUserAvatar;

  // 2. Authorization & Access Control Check: Host and joined players only
  const { isHost, canAccessChat } = useMemo(() => {
    if (!game) {
      return { isHost: false, isJoined: false, canAccessChat: false };
    }

    const normCurrentName = effectiveUserName.trim().toLowerCase();

    // Check host status
    const matchesHostName = Boolean(
      game.hostName && normCurrentName && game.hostName.trim().toLowerCase() === normCurrentName
    );
    const matchesHostId = Boolean(
      game.hostId && effectiveUserId && game.hostId === effectiveUserId
    );
    const userIsHost = matchesHostName || matchesHostId;

    // Check joined roster status
    const inGameMembers = Boolean(
      game.members &&
        game.members.some(
          (m) =>
            (m.id && effectiveUserId && m.id === effectiveUserId) ||
            (m.name && normCurrentName && m.name.trim().toLowerCase() === normCurrentName)
        )
    );

    const inJoinedList = Boolean(
      joinedPlayers.some(
        (p) =>
          (p.id && effectiveUserId && p.id === effectiveUserId) ||
          (p.name && normCurrentName && p.name.trim().toLowerCase() === normCurrentName)
      )
    );

    const userIsJoined = inGameMembers || inJoinedList;

    return {
      isHost: userIsHost,
      isJoined: userIsJoined,
      canAccessChat: userIsHost || userIsJoined,
    };
  }, [game, effectiveUserId, effectiveUserName, joinedPlayers]);

  // Standardized canonical chat room key (always prefer canonical UUID session.id)
  const gameIdProp = game?.id;
  const gameSessionIdProp = game?.sessionId;
  const gameInviteCodeProp = game?.inviteCode;
  const gameHostIdProp = game?.hostId;
  const gameHostNameProp = game?.hostName;
  const gameTitleProp = game?.title;

  const chatRoomId = useMemo(() => {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (gameSessionIdProp && uuidRegex.test(gameSessionIdProp)) return gameSessionIdProp;
    if (gameIdProp && uuidRegex.test(gameIdProp)) return gameIdProp;
    return gameSessionIdProp || gameIdProp || '';
  }, [gameSessionIdProp, gameIdProp]);

  const legacyRoomKeys = useMemo(() => {
    const keys = new Set<string>();
    if (gameIdProp && gameIdProp !== chatRoomId) keys.add(gameIdProp);
    if (gameSessionIdProp && gameSessionIdProp !== chatRoomId) keys.add(gameSessionIdProp);
    if (gameInviteCodeProp) {
      keys.add(`game_${gameInviteCodeProp}`);
      keys.add(gameInviteCodeProp);
    }
    return Array.from(keys);
  }, [gameIdProp, gameSessionIdProp, gameInviteCodeProp, chatRoomId]);

  const altId = legacyRoomKeys[0];

  type LocalChatMessage = ChatMessage & { sendStatus?: 'sending' | 'sent' | 'failed'; errorMsg?: string };
  const [failedMessages, setFailedMessages] = useState<LocalChatMessage[]>([]);

  const markCurrentChatRead = useCallback(() => {
    const allGameKeys = Array.from(
      new Set(
        [
          gameIdProp,
          gameSessionIdProp,
          chatRoomId,
          altId,
          ...(legacyRoomKeys || []),
        ].filter(Boolean) as string[]
      )
    );
    markGameChatAsRead(
      allGameKeys,
      undefined,
      gameTitleProp,
      {
        id: effectiveUserId,
        name: effectiveUserName,
      },
      true
    );
  }, [chatRoomId, altId, gameIdProp, gameSessionIdProp, gameTitleProp, legacyRoomKeys, effectiveUserId, effectiveUserName]);

  // Auto-scroll down to latest messages whenever virtual keyboard opens or viewport adjusts
  useEffect(() => {
    if (activeTab !== 'chat') return;
    scrollToBottom('smooth');
    const timer1 = setTimeout(() => scrollToBottom('smooth'), 120);
    const timer2 = setTimeout(() => scrollToBottom('smooth'), 280);
    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
    };
  }, [isKeyboardOpen, viewportHeight, activeTab, scrollToBottom]);

  // Load / refresh messages from server and sync with local cache
  const loadMessages = useCallback(
    async (isInitial = false) => {
      if (!chatRoomId) {
        setMessages([]);
        setLoadingMessages(false);
        return;
      }
      if (!isInitial) setIsRefreshingHistory(true);

      const hostInfo = { hostId: gameHostIdProp, hostName: gameHostNameProp };
      try {
        const persisted = await fetchGameMessages(chatRoomId, gameIdProp, hostInfo);
        let hasNewMessages = false;
        setMessages((prev) => {
          const byId = new Map(prev.map((m) => [m.id, m]));
          let changed = false;
          for (const m of persisted) {
            if (!byId.has(m.id)) {
              byId.set(m.id, m);
              changed = true;
            }
          }
          if (changed) {
            hasNewMessages = true;
          }
          const nextList = changed ? Array.from(byId.values()) : prev;
          if (typeof window !== 'undefined') {
            try {
              localStorage.setItem(`sportsync_chat_${chatRoomId}`, JSON.stringify(nextList.slice(-250)));
            } catch {}
          }
          return nextList;
        });

        if (isInitial) {
          setLoadingMessages(false);
          markCurrentChatRead();
          setTimeout(() => scrollToBottom('auto'), 50);
        } else if (hasNewMessages) {
          markCurrentChatRead();
          setTimeout(() => scrollToBottom('smooth'), 50);
        }
      } catch (err) {
        console.warn('[MatchChat] Error loading messages:', err);
        if (isInitial) setLoadingMessages(false);
      } finally {
        setIsRefreshingHistory(false);
      }
    },
    [chatRoomId, gameHostIdProp, gameHostNameProp, gameIdProp, markCurrentChatRead, scrollToBottom]
  );

  // 3. Initialize cache & subscribe to real-time message changes + clean fallback poll
  useEffect(() => {
    if (!chatRoomId) {
      setMessages([]);
      setLoadingMessages(false);
      return;
    }

    // Initialize from local cache & migrate any legacy invite-code cache entries into canonical room ID
    let initialCached: ChatMessage[] = [];
    if (typeof window !== 'undefined') {
      try {
        const mergedMap = new Map<string, ChatMessage>();
        for (const legacyKey of legacyRoomKeys) {
          const rawLegacy = localStorage.getItem(`sportsync_chat_${legacyKey}`);
          if (rawLegacy) {
            const parsedLegacy: ChatMessage[] = JSON.parse(rawLegacy);
            if (Array.isArray(parsedLegacy)) {
              parsedLegacy.forEach((m) => {
                if (m?.id) mergedMap.set(m.id, m);
              });
            }
            localStorage.removeItem(`sportsync_chat_${legacyKey}`);
          }
        }
        const raw = localStorage.getItem(`sportsync_chat_${chatRoomId}`);
        if (raw) {
          const parsed: ChatMessage[] = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            parsed.forEach((m) => {
              if (m?.id) mergedMap.set(m.id, m);
            });
          }
        }
        initialCached = Array.from(mergedMap.values());
        if (initialCached.length > 0) {
          localStorage.setItem(`sportsync_chat_${chatRoomId}`, JSON.stringify(initialCached.slice(-250)));
        }
      } catch {}
    }
    setMessages(initialCached);
    setLoadingMessages(initialCached.length === 0);

    let isMounted = true;
    const hostInfo = { hostId: game?.hostId, hostName: game?.hostName };

    loadMessages(true);

    // Subscribe to real-time message changes using canonical room ID first so channel matches server broadcast
    const unsubscribe = subscribeToGameChat(chatRoomId, altId, hostInfo, (incoming) => {
      if (!isMounted) return;

      markCurrentChatRead();

      setMessages((prev) => {
        if (prev.some((m) => m.id === incoming.id)) {
          return prev;
        }
        const nextList = [...prev, incoming];
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(`sportsync_chat_${chatRoomId}`, JSON.stringify(nextList.slice(-250)));
          } catch {}
        }
        return nextList;
      });

      scrollToBottom();
    });

    // Clean 5-second fallback poll for environments where Realtime WebSocket is delayed
    const pollInterval = setInterval(() => {
      if (isMounted) {
        loadMessages(false);
      }
    }, 5000);

    return () => {
      isMounted = false;
      clearInterval(pollInterval);
      unsubscribe();
    };
  }, [chatRoomId, altId, game?.hostId, game?.hostName, legacyRoomKeys, loadMessages, markCurrentChatRead, scrollToBottom]);

  // Stable string signature for members to avoid re-triggering effect when array reference changes
  const membersSignature = useMemo(() => {
    return (game?.members || []).map((m) => `${m.id || ''}:${m.name || ''}`).join('|');
  }, [game?.members]);

  // 4. Fetch actual game participants from Supabase (host and joined players)
  useEffect(() => {
    if (!game?.id) {
      setHostParticipant(null);
      setJoinedPlayers([]);
      setLoadingParticipants(false);
      return;
    }

    setLoadingParticipants(true);
    let isMounted = true;

    fetchGameParticipants({
      gameId: game.id,
      sessionId: game.sessionId,
      hostId: game.hostId,
      hostName: game.hostName,
      hostAvatar: game.hostAvatar,
      existingMembers: game.members || [],
    })
      .then(({ host, joined }) => {
        if (!isMounted) return;
        setHostParticipant(host);
        setJoinedPlayers(joined);
        setLoadingParticipants(false);
      })
      .catch((err) => {
        console.warn('[MatchChat] Error loading participants:', err);
        if (isMounted) {
          setHostParticipant({
            id: game.hostId,
            name: game.hostName || 'Organizer',
            avatar: game.hostAvatar || 'alex',
            role: 'Host',
            isHost: true,
          });
          setJoinedPlayers([]);
          setLoadingParticipants(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [game?.id, game?.sessionId, game?.hostId, game?.hostName, game?.hostAvatar, membersSignature]);

  // Memoize displayed messages to assign isMe cleanly without mutating or re-fetching messages state
  const displayMessages = useMemo(() => {
    const normUser = effectiveUserName.trim().toLowerCase();
    return messages.map((m) => {
      const isMe = Boolean(
        m.isMe ||
          (m.senderId && effectiveUserId && m.senderId === effectiveUserId) ||
          (m.senderName && m.senderName.trim().toLowerCase() === normUser)
      );
      return m.isMe === isMe ? m : { ...m, isMe };
    });
  }, [messages, effectiveUserId, effectiveUserName]);

  // Chronologically group chat messages by date for in-feed dividers
  const groupedChatMessages = useMemo(() => {
    const groups: Array<{
      dateKey: string;
      dateLabel: string;
      messages: ChatMessage[];
    }> = [];

    const map = new Map<string, { dateKey: string; dateLabel: string; messages: ChatMessage[] }>();

    for (const msg of displayMessages) {
      const dateLabel = formatChatHistoryDate(msg.createdAt);
      const dateKey = msg.createdAt ? msg.createdAt.split('T')[0] : dateLabel;

      if (!map.has(dateKey)) {
        const entry = { dateKey, dateLabel, messages: [] };
        map.set(dateKey, entry);
        groups.push(entry);
      }
      map.get(dateKey)!.messages.push(msg);
    }

    return groups;
  }, [displayMessages]);

  // Chat History analytics & participant intelligence
  const chatHistoryStats = useMemo(() => {
    const totalCount = displayMessages.length;
    const senderMap = new Map<
      string,
      {
        name: string;
        avatar: AvatarId;
        isHost: boolean;
        count: number;
        isMe: boolean;
        senderId?: string;
      }
    >();

    let earliestTime: string | null = null;
    let latestTime: string | null = null;

    displayMessages.forEach((m) => {
      const key = m.senderId || m.senderName.trim().toLowerCase();
      const existing = senderMap.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        senderMap.set(key, {
          name: m.senderName,
          avatar: m.avatarId || 'alex',
          isHost: Boolean(m.isHost),
          count: 1,
          isMe: Boolean(m.isMe),
          senderId: m.senderId,
        });
      }

      if (m.createdAt) {
        if (!earliestTime || new Date(m.createdAt) < new Date(earliestTime)) {
          earliestTime = m.createdAt;
        }
        if (!latestTime || new Date(m.createdAt) > new Date(latestTime)) {
          latestTime = m.createdAt;
        }
      }
    });

    const contributors = Array.from(senderMap.values()).sort((a, b) => b.count - a.count);

    let dateSpanText = 'Recent';
    if (earliestTime && latestTime) {
      const earliestLabel = formatChatHistoryDate(earliestTime);
      const latestLabel = formatChatHistoryDate(latestTime);
      dateSpanText = earliestLabel === latestLabel ? earliestLabel : `${earliestLabel} – ${latestLabel}`;
    }

    const hostMsgCount = displayMessages.filter((m) => m.isHost).length;
    const myMsgCount = displayMessages.filter((m) => m.isMe).length;

    return {
      totalCount,
      contributors,
      dateSpanText,
      hostMsgCount,
      myMsgCount,
      uniqueChattersCount: contributors.length,
    };
  }, [displayMessages]);

  // Filtered messages for dedicated Chat History view
  const filteredHistoryMessages = useMemo(() => {
    const q = historySearchQuery.trim().toLowerCase();
    return displayMessages.filter((m) => {
      // 1. Sender filter
      if (historySenderFilter === 'host') {
        if (!m.isHost) return false;
      } else if (historySenderFilter === 'me') {
        if (!m.isMe) return false;
      } else if (historySenderFilter !== 'all') {
        const matchesSender =
          m.senderName.trim().toLowerCase() === historySenderFilter.toLowerCase() ||
          (m.senderId && m.senderId === historySenderFilter);
        if (!matchesSender) return false;
      }

      // 2. Keyword query filter
      if (q) {
        const inText = m.text.toLowerCase().includes(q);
        const inSender = m.senderName.toLowerCase().includes(q);
        return inText || inSender;
      }

      return true;
    });
  }, [displayMessages, historySearchQuery, historySenderFilter]);

  // Grouped filtered history messages
  const groupedHistoryMessages = useMemo(() => {
    const groups: Array<{
      dateKey: string;
      dateLabel: string;
      messages: ChatMessage[];
    }> = [];

    const map = new Map<string, { dateKey: string; dateLabel: string; messages: ChatMessage[] }>();

    for (const msg of filteredHistoryMessages) {
      const dateLabel = formatChatHistoryDate(msg.createdAt);
      const dateKey = msg.createdAt ? msg.createdAt.split('T')[0] : dateLabel;

      if (!map.has(dateKey)) {
        const entry = { dateKey, dateLabel, messages: [] };
        map.set(dateKey, entry);
        groups.push(entry);
      }
      map.get(dateKey)!.messages.push(msg);
    }

    return groups;
  }, [filteredHistoryMessages]);

  // In-chat live search matching set
  const inChatMatchingIds = useMemo(() => {
    const q = inChatSearchQuery.trim().toLowerCase();
    if (!q || !inChatSearchOpen) return new Set<string>();
    const matches = new Set<string>();
    for (const m of displayMessages) {
      if (m.text.toLowerCase().includes(q) || m.senderName.toLowerCase().includes(q)) {
        matches.add(m.id);
      }
    }
    return matches;
  }, [displayMessages, inChatSearchQuery, inChatSearchOpen]);

  // Other authorized match chats for multi-match switching
  const otherAuthorizedGames = useMemo(() => {
    if (!allGames || allGames.length === 0) return [];
    return allGames.filter((g) => {
      if (g.id === gameIdProp || (gameSessionIdProp && g.sessionId === gameSessionIdProp)) {
        return false;
      }
      return isUserAuthorizedForChat(g, effectiveUserId, effectiveUserName);
    });
  }, [allGames, gameIdProp, gameSessionIdProp, effectiveUserId, effectiveUserName]);

  // Jump from history / search directly to message in live chat view
  const jumpToMessage = useCallback((messageId: string) => {
    setActiveTab('chat');
    setHighlightedMessageId(messageId);
    setTimeout(() => {
      const el = document.getElementById(`chat-msg-${messageId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 120);
    setTimeout(() => {
      setHighlightedMessageId((cur) => (cur === messageId ? null : cur));
    }, 2800);
  }, []);

  // Dynamic spots calculation (null spotsTotal = Open to all / Unlimited)
  const spotsTotal: number | null = game?.spotsTotal === null ? null : (game?.spotsTotal ?? 10);
  const isUnlimitedSpots = spotsTotal === null;
  const confirmedCount = (hostParticipant ? 1 : 0) + joinedPlayers.length;
  const rawSpotsJoined = Math.max(confirmedCount, game?.spotsJoined || confirmedCount);
  const spotsJoined = isUnlimitedSpots ? rawSpotsJoined : Math.min(spotsTotal as number, rawSpotsJoined);
  const spotsLeft = isUnlimitedSpots ? Infinity : Math.max(0, (spotsTotal as number) - spotsJoined);
  const matchTitle = game?.title || 'SportSync Match';

  // Format & Export Chat Transcript
  const handleExportTranscript = useCallback(async () => {
    if (displayMessages.length === 0) {
      showFeedback('No messages to export.', 'error');
      return;
    }
    const formattedTimeLabel = formatTimeRange12h(game?.time, game?.endTime ?? game?.endsAt ?? null);
    const scheduleStr =
      game?.date && formattedTimeLabel
        ? `${game.date} • ${formattedTimeLabel}`
        : (game as any)?.schedule || game?.date || formattedTimeLabel || '';

    const lines: string[] = [
      `=== SportSync Match Chat Transcript ===`,
      `Match: ${matchTitle}`,
      `Sport: ${game?.sport || 'Pickup Match'}`,
      `Venue: ${game?.locationName || 'Naga City Venue'}`,
      `Schedule: ${scheduleStr}`,
      `Total Messages: ${displayMessages.length}`,
      `Active Chatters: ${chatHistoryStats.uniqueChattersCount}`,
      `Exported: ${new Date().toLocaleString('en-US', { timeZone: 'Asia/Manila' })}`,
      `========================================\n`,
    ];

    displayMessages.forEach((m) => {
      const roleTag = m.isHost ? ' (Host)' : m.isMe ? ' (You)' : '';
      const dateStr = m.createdAt ? formatManilaDateShort(m.createdAt) : '';
      const timeDisplay = dateStr ? `${dateStr} ${m.time}` : m.time;
      lines.push(`[${timeDisplay}] ${m.senderName}${roleTag}: ${m.text}`);
    });

    const transcriptText = lines.join('\n');

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(transcriptText);
      } else if (typeof document !== 'undefined') {
        const textarea = document.createElement('textarea');
        textarea.value = transcriptText;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedTranscript(true);
      showFeedback('Chat transcript copied to clipboard!', 'success');
      setTimeout(() => setCopiedTranscript(false), 2500);
    } catch {
      showFeedback('Failed to copy transcript to clipboard.', 'error');
    }
  }, [displayMessages, game, matchTitle, chatHistoryStats.uniqueChattersCount, showFeedback]);

  // Clear local cache & reload fresh history from server
  const handleClearCacheAndReload = useCallback(async () => {
    if (typeof window !== 'undefined' && chatRoomId) {
      try {
        localStorage.removeItem(`sportsync_chat_${chatRoomId}`);
        for (const k of legacyRoomKeys) {
          localStorage.removeItem(`sportsync_chat_${k}`);
        }
      } catch {}
    }
    showFeedback('Local cache reset. Syncing fresh history...', 'success');
    await loadMessages(true);
  }, [chatRoomId, legacyRoomKeys, loadMessages, showFeedback]);

  // 5. Send Message Handler (surfaces real DB persistence errors with per-message retry)
  const submitMessageText = async (textToSend: string, retryTempId?: string) => {
    if (!textToSend.trim() || !chatRoomId || isSending) return;
    setIsSending(true);
    if (retryTempId) {
      setFailedMessages((prev) => prev.filter((m) => m.id !== retryTempId));
    }

    try {
      const senderDisplayName = isHost && game?.hostName ? game.hostName : effectiveUserName;

      const recipientMap = new Map<string, { id?: string; name: string }>();
      const normSender = senderDisplayName.trim().toLowerCase();

      const hostName = game?.hostName || hostParticipant?.name;
      const hostId = game?.hostId || hostParticipant?.id;
      if (hostName && hostName.trim().toLowerCase() !== normSender && (!hostId || !effectiveUserId || hostId !== effectiveUserId)) {
        recipientMap.set((hostId || hostName).toLowerCase(), { id: hostId, name: hostName });
      }

      [...joinedPlayers, ...(game?.members || [])].forEach((p) => {
        if (!p?.name) return;
        const normPName = p.name.trim().toLowerCase();
        if (normPName !== normSender && (!p.id || !effectiveUserId || p.id !== effectiveUserId)) {
          const key = (p.id || normPName).toLowerCase();
          if (!recipientMap.has(key)) {
            recipientMap.set(key, { id: p.id, name: p.name });
          }
        }
      });

      const recipientsList = Array.from(recipientMap.values());
      const formattedTimeLabel = formatTimeRange12h(game?.time, game?.endTime ?? game?.endsAt ?? null);
      const scheduleStr =
        game?.date && formattedTimeLabel
          ? `${game.date} • ${formattedTimeLabel}`
          : (game as any)?.schedule || game?.date || formattedTimeLabel || '';

      const sentMsg = await sendGameMessage({
        gameId: chatRoomId,
        senderId: effectiveUserId,
        senderName: senderDisplayName,
        senderAvatar: effectiveUserAvatar,
        text: textToSend.trim(),
        isHost,
        gameTitle: matchTitle,
        sport: game?.sport,
        locationName: game?.locationName,
        schedule: scheduleStr,
        recipients: recipientsList,
      });

      setMessages((prev) => {
        if (prev.some((m) => m.id === sentMsg.id)) return prev;
        const nextList = [...prev, { ...sentMsg, isMe: true }];
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(`sportsync_chat_${chatRoomId}`, JSON.stringify(nextList.slice(-250)));
          } catch {}
        }
        return nextList;
      });

      await broadcastGameMessage(chatRoomId, sentMsg);
      scrollToBottom();
    } catch (err: any) {
      console.warn('[MatchChat] Failed to persist message:', err);
      const errMsg = err?.message || 'Could not save message. Tap retry to send again.';
      const failedItem: LocalChatMessage = {
        id: retryTempId || `failed_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        senderId: effectiveUserId,
        senderName: isHost && game?.hostName ? game.hostName : effectiveUserName,
        avatarId: effectiveUserAvatar,
        text: textToSend.trim(),
        time: formatTime12h(new Date().toISOString()),
        createdAt: new Date().toISOString(),
        isMe: true,
        isHost,
        sendStatus: 'failed',
        errorMsg: errMsg,
      };
      setFailedMessages((prev) => [...prev, failedItem]);
      showFeedback(errMsg, 'error');
      scrollToBottom();
    } finally {
      setIsSending(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || !chatRoomId || isSending) return;
    const textToSend = inputText.trim();
    setInputText('');
    await submitMessageText(textToSend);
  };

  const handleQuickReply = (text: string) => {
    setInputText(text);
  };

  const handleShareRosterLink = async () => {
    if (!game) return;
    await shareMatch(game, (msg) => {
      setCopiedLink(true);
      showFeedback(msg);
      setTimeout(() => setCopiedLink(false), 2500);
    });
  };

  const handleMentionPlayer = (playerName: string) => {
    setInputText(`@${playerName} `);
    setActiveTab('chat');
    showFeedback(`Mentioning @${playerName}`);
  };

  // Helper to highlight matching text in history items
  const renderHighlightedText = (text: string, query: string) => {
    if (!query.trim()) return text;
    const q = query.trim();
    const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'));
    return parts.map((part, i) =>
      part.toLowerCase() === q.toLowerCase() ? (
        <span key={i} className="bg-[#C8FF2E]/30 text-[#C8FF2E] font-bold px-0.5 rounded">
          {part}
        </span>
      ) : (
        part
      )
    );
  };

  // Case A: No Game Selected
  if (!game) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-[#0B0F0C] text-[#F4F7F0] p-6 text-center select-none">
        <div className="w-16 h-16 rounded-3xl bg-[#141A15] border border-white/10 flex items-center justify-center text-[#A5B0A6] mb-4">
          <MessageSquare className="w-8 h-8 text-[#A5B0A6]" />
        </div>
        <h2 className="font-display font-black text-xl text-[#F4F7F0] mb-2">No Match Selected</h2>
        <p className="text-xs text-[#A5B0A6] max-w-xs mb-6">
          Please select a match from Discover Games or your matches to access its group chat and roster.
        </p>
        <button
          onClick={onBack}
          className="px-6 py-3 rounded-2xl bg-[#C8FF2E] text-[#0B0F0C] font-bold text-xs flex items-center gap-2 hover:bg-[#d4ff52] transition-all press-scale"
        >
          <ArrowLeft className="w-4 h-4 stroke-[2.5]" />
          <span>Return to Matches</span>
        </button>
      </div>
    );
  }

  // Case B: Access Restricted — Only Host and Joined Players allowed
  if (!canAccessChat) {
    return (
      <div className="w-full h-full flex flex-col bg-[#0B0F0C] text-[#F4F7F0] select-none relative">
        {/* Header */}
        <div className="px-4 py-4 border-b border-white/5 bg-[#141A15] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <button
              onClick={onBack}
              className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale"
              title="Back"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h2 className="font-display font-bold text-sm text-[#F4F7F0] truncate max-w-[200px]">
                {matchTitle}
              </h2>
              <span className="text-[11px] text-[#A5B0A6]">Private Match Group</span>
            </div>
          </div>
        </div>

        {/* Access Restricted Lock Card */}
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-18 h-18 rounded-3xl bg-[#1C241E] border border-white/10 flex items-center justify-center text-[#C8FF2E] mb-5 shadow-[0_0_40px_rgba(200,255,46,0.1)]">
            <Lock className="w-9 h-9 stroke-[2.5]" />
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[11px] font-bold uppercase tracking-wider mb-3">
            <Shield className="w-3.5 h-3.5" />
            <span>Chat Restricted</span>
          </div>

          <h3 className="font-display font-black text-xl text-[#F4F7F0] mb-2">
            Match Chat is Private
          </h3>

          <p className="text-xs text-[#A5B0A6] max-w-sm leading-relaxed mb-6">
            This match chat is private and only accessible to the match host and confirmed players in the roster. Join the roster to send and read messages.
          </p>

          <div className="w-full max-w-xs space-y-2.5">
            {onOpenMatchDetail && (
              <button
                onClick={onOpenMatchDetail}
                className="w-full h-12 rounded-2xl bg-[#C8FF2E] text-[#0B0F0C] font-bold text-xs flex items-center justify-center gap-2 hover:bg-[#d4ff52] transition-all press-scale shadow-sm"
              >
                <span>View Match Details & Join Roster</span>
                <ChevronRight className="w-4 h-4 stroke-[2.5]" />
              </button>
            )}

            <button
              onClick={onBack}
              className="w-full h-12 rounded-2xl bg-[#141A15] border border-white/10 text-xs font-bold text-[#F4F7F0] hover:bg-[#1C241E] transition-all press-scale flex items-center justify-center gap-2"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Matches</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Case C: Authorized Host or Joined Player — Full Match Group Chat, Chat History & Roster
  return (
    <div className="w-full h-[var(--vvh,100%)] max-h-[var(--vvh,100%)] flex flex-col justify-between bg-[#0B0F0C] text-[#F4F7F0] select-none relative overflow-hidden">
      {/* Toast Feedback (fallback when parent onToast is not provided) */}
      {feedback && (
        <div
          className={`fixed top-4 left-1/2 -translate-x-1/2 z-[700] w-11/12 max-w-sm p-3.5 rounded-2xl bg-[#141A15] border shadow-[0_10px_30px_rgba(0,0,0,0.8)] backdrop-blur-xl flex items-center gap-2.5 animate-in slide-in-from-top-4 duration-200 ${
            feedback.tone === 'error' ? 'border-[#FF8FC7]/40' : 'border-[#C8FF2E]/40'
          }`}
        >
          {feedback.tone === 'error' ? (
            <AlertCircle className="w-5 h-5 text-[#FF8FC7] shrink-0" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-[#C8FF2E] shrink-0" />
          )}
          <span className="text-xs font-semibold text-[#F4F7F0] flex-1">
            {feedback.message}
          </span>
        </div>
      )}

      {/* 1. Header with Title & Quick Switcher */}
      <div className="px-4 pt-4 pb-2 border-b border-white/5 bg-[#141A15] shrink-0 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={onBack}
              className="w-9 h-9 rounded-full bg-[#1C241E] text-[#A5B0A6] hover:text-white flex items-center justify-center transition-colors press-scale shrink-0"
              title="Back"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h2 className="font-display font-bold text-sm text-[#F4F7F0] truncate">
                {matchTitle}
              </h2>
              <div className="flex items-center gap-1.5 text-[11px] text-[#A5B0A6]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#C8FF2E] animate-pulse" />
                <span className="text-[#C8FF2E] font-medium truncate">
                  {isUnlimitedSpots
                    ? `${spotsJoined} player${spotsJoined === 1 ? '' : 's'} · Open to all`
                    : `${spotsJoined} of ${spotsTotal} in squad`}
                </span>
                <span>•</span>
                <span className="truncate">{game.sport || 'Match'}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Search messages toggle */}
            <button
              type="button"
              onClick={() => {
                if (activeTab !== 'chat') {
                  setActiveTab('chat');
                  setInChatSearchOpen(true);
                } else {
                  setInChatSearchOpen(!inChatSearchOpen);
                }
              }}
              title="Search Chat History"
              aria-label="Search Chat History"
              className={`w-9 h-9 rounded-full border flex items-center justify-center transition-all press-scale ${
                inChatSearchOpen && activeTab === 'chat'
                  ? 'bg-[#C8FF2E] text-[#0B0F0C] border-[#C8FF2E]'
                  : 'bg-[#1C241E] border-white/10 text-[#A5B0A6] hover:text-white'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>

            {/* Chat History shortcut */}
            <button
              type="button"
              onClick={() => setActiveTab(activeTab === 'history' ? 'chat' : 'history')}
              title="Chat History & Archive"
              aria-label="Chat History & Archive"
              className={`w-9 h-9 rounded-full border flex items-center justify-center transition-all press-scale ${
                activeTab === 'history'
                  ? 'bg-[#C8FF2E] text-[#0B0F0C] border-[#C8FF2E]'
                  : 'bg-[#1C241E] border-white/10 text-[#C8FF2E] hover:bg-[#C8FF2E]/10'
              }`}
            >
              <History className="w-4 h-4" />
            </button>

            {/* Share Match Link */}
            <button
              type="button"
              onClick={handleShareRosterLink}
              title="Share Match Link"
              aria-label="Share Match Link"
              className="w-9 h-9 rounded-full bg-[#1C241E] border border-white/10 text-[#C8FF2E] hover:bg-[#C8FF2E] hover:text-[#0B0F0C] flex items-center justify-center transition-all press-scale"
            >
              <Share2 className="w-4 h-4" />
            </button>

            {/* Toggle Roster Button */}
            <button
              type="button"
              onClick={() => setActiveTab(activeTab === 'roster' ? 'chat' : 'roster')}
              className={`h-9 px-3 rounded-full border text-xs font-bold flex items-center gap-1.5 transition-all press-scale ${
                activeTab === 'roster'
                  ? 'bg-[#C8FF2E] text-[#0B0F0C] border-[#C8FF2E]'
                  : 'bg-[#1C241E] text-[#A5B0A6] border-white/10 hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Roster</span>
            </button>
          </div>
        </div>

        {/* Segmented View Switcher: Chat vs History vs Roster */}
        <div className="grid grid-cols-3 p-1 rounded-2xl bg-[#0B0F0C] border border-white/5">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all press-scale ${
              activeTab === 'chat'
                ? 'bg-[#1C241E] text-[#C8FF2E] shadow-sm'
                : 'text-[#A5B0A6] hover:text-[#F4F7F0]'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Chat</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all press-scale ${
              activeTab === 'history'
                ? 'bg-[#1C241E] text-[#C8FF2E] shadow-sm'
                : 'text-[#A5B0A6] hover:text-[#F4F7F0]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>History ({messages.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('roster')}
            className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all press-scale ${
              activeTab === 'roster'
                ? 'bg-[#1C241E] text-[#C8FF2E] shadow-sm'
                : 'text-[#A5B0A6] hover:text-[#F4F7F0]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Roster ({isUnlimitedSpots ? spotsJoined : `${spotsJoined}/${spotsTotal}`})</span>
          </button>
        </div>
      </div>

      {/* 2. Main Body: Chat Log OR Chat History Hub OR Interactive Roster View */}
      {activeTab === 'chat' ? (
        <>
          {/* In-Chat Live Search Bar (shown when search icon is tapped) */}
          {inChatSearchOpen && (
            <div className="px-4 py-2 bg-[#141A15] border-b border-white/5 flex items-center gap-2 shrink-0 animate-in slide-in-from-top-2 duration-150">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#A5B0A6] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={inChatSearchQuery}
                  onChange={(e) => setInChatSearchQuery(e.target.value)}
                  placeholder="Search in this chat history..."
                  autoFocus
                  className="w-full h-9 pl-9 pr-8 rounded-xl bg-[#1C241E] border border-white/10 text-xs text-[#F4F7F0] focus:border-[#C8FF2E] focus:outline-none placeholder:text-[#6F7B71]"
                />
                {inChatSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setInChatSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#A5B0A6] hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {inChatSearchQuery && (
                <span className="text-[11px] text-[#C8FF2E] font-bold shrink-0">
                  {inChatMatchingIds.size} match{inChatMatchingIds.size === 1 ? '' : 'es'}
                </span>
              )}

              <button
                type="button"
                onClick={() => {
                  setInChatSearchOpen(false);
                  setInChatSearchQuery('');
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#1C241E] text-xs font-semibold text-[#A5B0A6] hover:text-white transition-colors"
              >
                Close
              </button>
            </div>
          )}

          {/* Chat Log (Scrollable) */}
          <div ref={chatLogRef} className="flex-1 p-4 overflow-y-auto no-scrollbar space-y-3 overscroll-contain">
            <SystemMessage
              text={`Match scheduled • ${spotsJoined} spots confirmed • Pitch: ${game.locationName}`}
            />

            {/* Loading Indicator */}
            {loadingMessages && messages.length === 0 && (
              <div className="py-8 flex flex-col items-center justify-center text-[#A5B0A6] space-y-2">
                <Loader2 className="w-5 h-5 animate-spin text-[#C8FF2E]" />
                <span className="text-xs">Connecting to match chat...</span>
              </div>
            )}

            {/* Empty Messages State */}
            {!loadingMessages && messages.length === 0 && failedMessages.length === 0 && (
              <div className="py-12 flex flex-col items-center justify-center text-center px-4">
                <div className="w-12 h-12 rounded-2xl bg-[#141A15] border border-white/5 flex items-center justify-center text-[#A5B0A6] mb-3">
                  <MessageSquare className="w-6 h-6 text-[#A5B0A6]" />
                </div>
                <h4 className="font-display font-bold text-sm text-[#F4F7F0] mb-1">
                  No messages yet
                </h4>
                <p className="text-xs text-[#A5B0A6] max-w-xs mb-3">
                  Coordinate equipment, jerseys, and arrival time with the squad.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('history')}
                  className="text-xs text-[#C8FF2E] font-semibold hover:underline flex items-center gap-1"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>View chat history & archive</span>
                </button>
              </div>
            )}

            {/* Chronologically grouped messages with date divider chips */}
            {groupedChatMessages.map((group) => (
              <div key={group.dateKey} className="space-y-2">
                {/* Date separator chip */}
                <div className="flex items-center justify-center my-3">
                  <span className="px-3 py-1 rounded-full bg-[#141A15] border border-white/10 text-[10px] font-semibold text-[#A5B0A6] shadow-sm flex items-center gap-1.5">
                    <Calendar className="w-3 h-3 text-[#C8FF2E]" />
                    <span>{group.dateLabel}</span>
                  </span>
                </div>

                {/* Messages in this date block */}
                {group.messages.map((msg) => {
                  const isMatch = inChatMatchingIds.has(msg.id);
                  const isHighlighted = highlightedMessageId === msg.id;

                  return (
                    <div
                      key={msg.id}
                      id={`chat-msg-${msg.id}`}
                      className={`transition-all duration-300 rounded-2xl ${
                        isHighlighted
                          ? 'ring-2 ring-[#C8FF2E] bg-[#C8FF2E]/10 p-1 my-1 shadow-[0_0_20px_rgba(200,255,46,0.25)]'
                          : isMatch
                          ? 'border border-[#C8FF2E]/40 bg-[#C8FF2E]/5 rounded-2xl p-1 shadow-sm'
                          : ''
                      }`}
                    >
                      <ChatBubble message={msg} />
                    </div>
                  );
                })}
              </div>
            ))}

            {/* Failed messages with inline retry button */}
            {failedMessages.map((msg) => (
              <div key={msg.id} className="space-y-1 opacity-85">
                <ChatBubble message={msg} />
                <div className="flex items-center justify-end gap-2 pr-1">
                  <span className="text-[11px] text-[#FF8F8F] flex items-center gap-1">
                    <AlertCircle className="w-3 h-3" />
                    <span>Not saved</span>
                  </span>
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() => void submitMessageText(msg.text, msg.id)}
                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#FF5C5C]/20 border border-[#FF5C5C]/40 text-[11px] font-bold text-[#FF8F8F] hover:bg-[#FF5C5C]/30 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Retry</span>
                  </button>
                </div>
              </div>
            ))}

            <div ref={messagesEndRef} className="h-px w-full" />
          </div>

          {/* Quick Replies & Input Bar */}
          <div
            className={`p-3 bg-[#141A15] border-t border-white/5 space-y-2 shrink-0 ${
              isKeyboardOpen ? 'pb-2' : 'safe-area-bottom-12'
            }`}
          >
            {/* Quick replies */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {['On my way! 🏃', 'Bringing bibs', 'Pitch 2 right?', '10 mins away'].map((qr) => (
                <button
                  key={qr}
                  type="button"
                  onClick={() => handleQuickReply(qr)}
                  className="px-2.5 py-1 rounded-full bg-[#1C241E] border border-white/10 text-[11px] text-[#A5B0A6] hover:text-white whitespace-nowrap transition-colors"
                >
                  {qr}
                </button>
              ))}
            </div>

            {/* Input Bar */}
            <form onSubmit={handleSend} className="flex items-center gap-2">
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onFocus={() => {
                  scrollToBottom('smooth');
                  setTimeout(() => scrollToBottom('smooth'), 120);
                  setTimeout(() => scrollToBottom('smooth'), 300);
                }}
                placeholder="Message match group..."
                disabled={isSending}
                data-chat-input="true"
                className="flex-1 h-11 px-4 rounded-2xl bg-[#1C241E] border border-white/10 text-xs text-[#F4F7F0] focus:border-[#C8FF2E] focus:outline-none placeholder:text-[#6F7B71]"
              />

              <button
                type="submit"
                disabled={!inputText.trim() || isSending}
                className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-all press-scale shrink-0 shadow-sm ${
                  !inputText.trim() || isSending
                    ? 'bg-[#1C241E] text-[#6F7B71] border border-white/5 cursor-not-allowed'
                    : 'bg-[#C8FF2E] text-[#0B0F0C] hover:bg-[#d4ff52]'
                }`}
              >
                {isSending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4 stroke-[2.5]" />
                )}
              </button>
            </form>
          </div>
        </>
      ) : activeTab === 'history' ? (
        /* FUNCTIONAL CHAT HISTORY HUB VIEW */
        <div className="flex-1 p-4 overflow-y-auto no-scrollbar space-y-4">
          {/* 1. History Overview Banner */}
          <div className="p-4 rounded-3xl bg-[#141A15] border border-white/5 space-y-3">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-[10px] font-bold text-[#A5B0A6] uppercase tracking-wider block">
                  Match Chat History & Archive
                </span>
                <h3 className="font-display font-black text-lg text-[#F4F7F0]">
                  {matchTitle}
                </h3>
                <span className="text-xs text-[#A5B0A6] flex items-center gap-1.5 mt-0.5">
                  <MapPin className="w-3.5 h-3.5 text-[#C8FF2E]" />
                  <span>{game.locationName}</span>
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => loadMessages(false)}
                  disabled={isRefreshingHistory}
                  title="Sync Chat History"
                  className="w-9 h-9 rounded-xl bg-[#1C241E] border border-white/10 text-[#C8FF2E] hover:bg-[#253028] flex items-center justify-center transition-all press-scale"
                >
                  <RotateCcw
                    className={`w-4 h-4 ${isRefreshingHistory ? 'animate-spin' : ''}`}
                  />
                </button>

                <button
                  type="button"
                  onClick={handleExportTranscript}
                  title="Export Transcript"
                  className="h-9 px-3 rounded-xl bg-[#C8FF2E] text-[#0B0F0C] font-bold text-xs flex items-center gap-1.5 transition-all press-scale hover:bg-[#d4ff52]"
                >
                  {copiedTranscript ? (
                    <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedTranscript ? 'Copied' : 'Export'}</span>
                </button>
              </div>
            </div>

            {/* Metrics Grid */}
            <div className="grid grid-cols-3 gap-2 pt-1">
              <div className="p-2.5 rounded-2xl bg-[#0B0F0C] border border-white/5 text-center">
                <span className="text-[10px] text-[#A5B0A6] block">Messages</span>
                <span className="text-sm font-black text-[#F4F7F0]">
                  {chatHistoryStats.totalCount}
                </span>
              </div>
              <div className="p-2.5 rounded-2xl bg-[#0B0F0C] border border-white/5 text-center">
                <span className="text-[10px] text-[#A5B0A6] block">Active Chatters</span>
                <span className="text-sm font-black text-[#C8FF2E]">
                  {chatHistoryStats.uniqueChattersCount}
                </span>
              </div>
              <div className="p-2.5 rounded-2xl bg-[#0B0F0C] border border-white/5 text-center">
                <span className="text-[10px] text-[#A5B0A6] block">Date Span</span>
                <span className="text-xs font-bold text-[#F4F7F0] truncate block">
                  {chatHistoryStats.dateSpanText}
                </span>
              </div>
            </div>

            {/* Contributor Quick Filter Chips */}
            {chatHistoryStats.contributors.length > 0 && (
              <div className="pt-2 border-t border-white/5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[#A5B0A6]">
                  <span>Conversation Contributors</span>
                  <span className="text-[10px] text-[#6F7B71]">Tap to filter history</span>
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                  {chatHistoryStats.contributors.map((c) => {
                    const isSelected =
                      historySenderFilter.toLowerCase() === c.name.toLowerCase() ||
                      (c.senderId && historySenderFilter === c.senderId);
                    return (
                      <button
                        key={`contributor-${c.name}`}
                        type="button"
                        onClick={() =>
                          setHistorySenderFilter(isSelected ? 'all' : c.senderId || c.name)
                        }
                        className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold flex items-center gap-1.5 shrink-0 transition-all press-scale ${
                          isSelected
                            ? 'bg-[#C8FF2E] text-[#0B0F0C] font-bold shadow-sm'
                            : 'bg-[#1C241E] border border-white/10 text-[#F4F7F0] hover:border-white/20'
                        }`}
                      >
                        <UserAvatar id={c.avatar} name={c.name} size={18} />
                        <span className="truncate max-w-[90px]">{c.name}</span>
                        <span
                          className={`text-[9px] px-1 py-0.2 rounded-md ${
                            isSelected ? 'bg-[#0B0F0C]/20 text-[#0B0F0C]' : 'bg-white/10 text-[#A5B0A6]'
                          }`}
                        >
                          {c.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 2. History Search & Filters */}
          <div className="space-y-2">
            <div className="relative">
              <Search className="w-4 h-4 text-[#A5B0A6] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historySearchQuery}
                onChange={(e) => setHistorySearchQuery(e.target.value)}
                placeholder="Search history by message or player name..."
                className="w-full h-11 pl-10 pr-9 rounded-2xl bg-[#141A15] border border-white/10 text-xs text-[#F4F7F0] focus:border-[#C8FF2E] focus:outline-none placeholder:text-[#6F7B71]"
              />
              {historySearchQuery && (
                <button
                  type="button"
                  onClick={() => setHistorySearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#A5B0A6] hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setHistorySenderFilter('all')}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all press-scale shrink-0 ${
                  historySenderFilter === 'all'
                    ? 'bg-[#C8FF2E] text-[#0B0F0C]'
                    : 'bg-[#141A15] text-[#A5B0A6] border border-white/5 hover:text-white'
                }`}
              >
                All Messages ({displayMessages.length})
              </button>

              <button
                type="button"
                onClick={() => setHistorySenderFilter('host')}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all press-scale shrink-0 flex items-center gap-1 ${
                  historySenderFilter === 'host'
                    ? 'bg-[#C8FF2E] text-[#0B0F0C]'
                    : 'bg-[#141A15] text-[#A5B0A6] border border-white/5 hover:text-white'
                }`}
              >
                <Crown className="w-3 h-3" />
                <span>Host Only ({chatHistoryStats.hostMsgCount})</span>
              </button>

              <button
                type="button"
                onClick={() => setHistorySenderFilter('me')}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all press-scale shrink-0 ${
                  historySenderFilter === 'me'
                    ? 'bg-[#C8FF2E] text-[#0B0F0C]'
                    : 'bg-[#141A15] text-[#A5B0A6] border border-white/5 hover:text-white'
                }`}
              >
                My Messages ({chatHistoryStats.myMsgCount})
              </button>

              {historySenderFilter !== 'all' &&
                historySenderFilter !== 'host' &&
                historySenderFilter !== 'me' && (
                  <button
                    type="button"
                    onClick={() => setHistorySenderFilter('all')}
                    className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-[#C8FF2E] text-[#0B0F0C] flex items-center gap-1 shrink-0"
                  >
                    <span>Filter: {historySenderFilter}</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
            </div>
          </div>

          {/* 3. History Timeline / Grouped Messages */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-bold text-[#A5B0A6] uppercase tracking-wider">
                Conversation Archive ({filteredHistoryMessages.length})
              </span>
              <button
                type="button"
                onClick={handleClearCacheAndReload}
                className="text-[10px] text-[#A5B0A6] hover:text-[#C8FF2E] transition-colors flex items-center gap-1"
                title="Purge local cache and sync from server"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset Cache</span>
              </button>
            </div>

            {/* Filtered History Results */}
            {filteredHistoryMessages.length === 0 ? (
              <div className="p-8 rounded-3xl bg-[#141A15] border border-dashed border-white/10 text-center space-y-2">
                <FileText className="w-8 h-8 text-[#A5B0A6] mx-auto opacity-60" />
                <h4 className="font-display font-bold text-sm text-[#F4F7F0]">
                  No messages found
                </h4>
                <p className="text-xs text-[#A5B0A6] max-w-xs mx-auto">
                  {historySearchQuery || historySenderFilter !== 'all'
                    ? 'Try clearing the search query or changing filters to view earlier chat history.'
                    : 'No messages have been posted in this match chat yet.'}
                </p>
                {(historySearchQuery || historySenderFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistorySearchQuery('');
                      setHistorySenderFilter('all');
                    }}
                    className="mt-2 px-3 py-1.5 rounded-xl bg-[#1C241E] text-xs font-bold text-[#C8FF2E] hover:bg-[#253028] transition-colors inline-flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Clear Search & Filters</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {groupedHistoryMessages.map((group) => (
                  <div key={`history-group-${group.dateKey}`} className="space-y-2">
                    {/* Date Divider */}
                    <div className="flex items-center gap-2 px-1">
                      <Calendar className="w-3.5 h-3.5 text-[#C8FF2E]" />
                      <span className="text-xs font-bold text-[#F4F7F0]">
                        {group.dateLabel}
                      </span>
                      <div className="flex-1 h-px bg-white/5" />
                      <span className="text-[10px] text-[#6F7B71]">
                        {group.messages.length} msg{group.messages.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    {/* Message Cards */}
                    <div className="space-y-1.5">
                      {group.messages.map((msg) => (
                        <div
                          key={`history-msg-${msg.id}`}
                          onClick={() => jumpToMessage(msg.id)}
                          className="p-3 rounded-2xl bg-[#141A15] border border-white/5 hover:border-[#C8FF2E]/30 transition-all cursor-pointer group space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2 min-w-0">
                              <UserAvatar id={msg.avatarId} name={msg.senderName} size={24} />
                              <span className="font-display font-bold text-xs text-[#F4F7F0] truncate">
                                {msg.senderName}
                              </span>
                              {msg.isHost && (
                                <span className="text-[9px] px-1.5 py-0.2 rounded-md bg-[#C8FF2E]/15 text-[#C8FF2E] font-bold border border-[#C8FF2E]/30 flex items-center gap-0.5">
                                  <Crown className="w-2.5 h-2.5 stroke-[3]" />
                                  <span>Host</span>
                                </span>
                              )}
                              {msg.isMe && (
                                <span className="text-[9px] px-1.5 py-0.2 rounded-md bg-white/10 text-[#A5B0A6] font-medium">
                                  You
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-[10px] text-[#6F7B71] font-mono">
                                {msg.time}
                              </span>
                              <div className="w-6 h-6 rounded-lg bg-[#1C241E] text-[#A5B0A6] group-hover:text-[#C8FF2E] group-hover:bg-[#C8FF2E]/10 flex items-center justify-center transition-all">
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              </div>
                            </div>
                          </div>

                          <p className="text-xs text-[#D1DDD3] leading-relaxed break-words pl-8">
                            {renderHighlightedText(msg.text, historySearchQuery)}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 4. Multi-Match Switcher: Other Authorized Match Chats */}
          {otherAuthorizedGames.length > 0 && (
            <div className="pt-2 border-t border-white/5 space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-bold text-[#A5B0A6] uppercase tracking-wider">
                  Other Match Chats ({otherAuthorizedGames.length})
                </span>
                {onOpenConversations && (
                  <button
                    type="button"
                    onClick={onOpenConversations}
                    className="text-[11px] text-[#C8FF2E] hover:underline font-semibold flex items-center gap-1"
                  >
                    <span>All Inboxes</span>
                    <ChevronRight className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                {otherAuthorizedGames.map((g) => (
                  <button
                    key={`other-match-${g.id}`}
                    type="button"
                    onClick={() => {
                      if (onSelectGame) {
                        onSelectGame(g);
                        setActiveTab('chat');
                      }
                    }}
                    className="w-full p-3 rounded-2xl bg-[#141A15] border border-white/5 hover:border-white/15 transition-all text-left flex items-center justify-between group press-scale"
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-[#1C241E] border border-white/5 flex items-center justify-center text-[#C8FF2E] shrink-0">
                        <MessageSquare className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h5 className="font-display font-bold text-xs text-[#F4F7F0] truncate group-hover:text-[#C8FF2E] transition-colors">
                          {g.title}
                        </h5>
                        <span className="text-[10px] text-[#A5B0A6] truncate block">
                          {g.sport} • {g.locationName}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-[11px] font-bold text-[#A5B0A6] group-hover:text-white transition-colors shrink-0">
                      <span>Switch</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* FUNCTIONAL CHAT ROSTER VIEW */
        <div className="flex-1 p-4 overflow-y-auto no-scrollbar space-y-4">
          {/* Roster Capacity Progress Card */}
          <div className="p-4 rounded-3xl bg-[#141A15] border border-white/5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-[#A5B0A6] uppercase tracking-wider block">
                  Roster Capacity
                </span>
                <h3 className="font-display font-black text-lg text-[#F4F7F0]">
                  {isUnlimitedSpots
                    ? `${spotsJoined} Confirmed Player${spotsJoined === 1 ? '' : 's'}`
                    : `${spotsJoined} / ${spotsTotal} Confirmed Players`}
                </h3>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                  isUnlimitedSpots
                    ? 'bg-[#C8FF2E]/15 text-[#C8FF2E] border border-[#C8FF2E]/30'
                    : spotsLeft === 0
                    ? 'bg-[#3DDC84]/20 text-[#3DDC84] border border-[#3DDC84]/30'
                    : 'bg-[#FF8FC7]/20 text-[#FF8FC7] border border-[#FF8FC7]/30'
                }`}
              >
                {isUnlimitedSpots ? 'Open to all' : spotsLeft === 0 ? 'Roster Full' : `${spotsLeft} Spots Open`}
              </span>
            </div>

            {/* Capacity Meter (shown when finite capacity is set) */}
            {!isUnlimitedSpots && spotsTotal !== null && (
              <div className="w-full h-2 rounded-full bg-[#1C241E] overflow-hidden">
                <div
                  className="h-full bg-[#C8FF2E] transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.round((spotsJoined / spotsTotal) * 100))}%` }}
                />
              </div>
            )}

            {/* Quick Share / Invite Action */}
            <div className="pt-1 flex items-center gap-2">
              <button
                type="button"
                onClick={handleShareRosterLink}
                className="flex-1 h-10 rounded-xl bg-[#C8FF2E] text-[#0B0F0C] font-bold text-xs flex items-center justify-center gap-2 transition-all press-scale hover:bg-[#d4ff52]"
              >
                {copiedLink ? <Check className="w-4 h-4 stroke-[2.5]" /> : <Share2 className="w-4 h-4" />}
                <span>{copiedLink ? 'Link Copied!' : 'Share Match / Invite Players'}</span>
              </button>

              {onOpenMatchDetail && (
                <button
                  type="button"
                  onClick={onOpenMatchDetail}
                  className="h-10 px-3.5 rounded-xl bg-[#1C241E] border border-white/10 text-xs font-bold text-[#F4F7F0] hover:bg-[#253028] transition-all press-scale flex items-center gap-1.5"
                >
                  <span>Details</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Roster Members List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-bold text-[#A5B0A6] uppercase tracking-wider">
                Confirmed Squad ({confirmedCount})
              </span>
              <span className="text-[10px] text-[#C8FF2E] font-medium">
                Tap player to mention
              </span>
            </div>

            {loadingParticipants ? (
              <div className="p-6 rounded-2xl bg-[#141A15] border border-white/5 flex items-center justify-center gap-2 text-xs text-[#A5B0A6]">
                <Loader2 className="w-4 h-4 animate-spin text-[#C8FF2E]" />
                <span>Loading match roster...</span>
              </div>
            ) : (
              <div className="space-y-2">
                {/* 1. Host Card */}
                {hostParticipant && (
                  <div
                    key={`host-${hostParticipant.id || hostParticipant.name}`}
                    className="p-3 rounded-2xl bg-[#141A15] border border-[#C8FF2E]/20 flex items-center justify-between hover:border-[#C8FF2E]/40 transition-all"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="relative">
                        <UserAvatar id={hostParticipant.avatar} name={hostParticipant.name} size={38} />
                        <div className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#C8FF2E] text-[#0B0F0C] flex items-center justify-center shadow-sm">
                          <Crown className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-display font-bold text-xs text-[#F4F7F0] truncate">
                            {hostParticipant.name}
                          </span>
                          <span className="text-[9px] px-1.5 py-0.5 rounded-md bg-[#C8FF2E]/10 text-[#C8FF2E] font-bold border border-[#C8FF2E]/30">
                            Host
                          </span>
                        </div>
                        <span className="text-[10px] text-[#3DDC84] flex items-center gap-1 mt-0.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#3DDC84]" />
                          Match Organizer
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleMentionPlayer(hostParticipant.name)}
                      className="px-2.5 py-1.5 rounded-xl bg-[#1C241E] hover:bg-[#253028] border border-white/10 text-[11px] font-semibold text-[#A5B0A6] hover:text-white transition-colors flex items-center gap-1 press-scale"
                    >
                      <MessageSquare className="w-3 h-3 text-[#C8FF2E]" />
                      <span>Chat</span>
                    </button>
                  </div>
                )}

                {/* 2. Joined Players Cards */}
                {joinedPlayers.map((player, idx) => (
                  <div
                    key={player.id || `${player.name}-${idx}`}
                    className="p-3 rounded-2xl bg-[#141A15] border border-white/5 flex items-center justify-between hover:border-white/15 transition-all"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <UserAvatar id={player.avatar} name={player.name} size={38} />

                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-display font-bold text-xs text-[#F4F7F0] truncate">
                            {player.name}
                          </span>
                          <span className="text-[9px] px-1.5 py-0.5 rounded-md bg-[#1C241E] text-[#A5B0A6] font-medium border border-white/5">
                            Player
                          </span>
                        </div>
                        <span className="text-[10px] text-[#3DDC84] flex items-center gap-1 mt-0.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#3DDC84]" />
                          Ready to play
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleMentionPlayer(player.name)}
                      className="px-2.5 py-1.5 rounded-xl bg-[#1C241E] hover:bg-[#253028] border border-white/10 text-[11px] font-semibold text-[#A5B0A6] hover:text-white transition-colors flex items-center gap-1 press-scale"
                    >
                      <MessageSquare className="w-3 h-3 text-[#C8FF2E]" />
                      <span>Chat</span>
                    </button>
                  </div>
                ))}

                {/* Empty State when no joined players yet */}
                {joinedPlayers.length === 0 && (
                  <div className="p-4 rounded-2xl bg-[#141A15]/50 border border-dashed border-white/10 text-center">
                    <p className="text-xs text-[#A5B0A6]">
                      No additional players have joined the roster yet.
                    </p>
                    <button
                      type="button"
                      onClick={handleShareRosterLink}
                      className="mt-2 text-xs text-[#C8FF2E] hover:underline font-semibold"
                    >
                      Invite teammates to join &rarr;
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Open Roster Slots */}
          {!isUnlimitedSpots && spotsLeft > 0 && (
            <div className="space-y-2">
              <span className="text-[11px] font-bold text-[#A5B0A6] uppercase tracking-wider px-1 block">
                Open Slots ({spotsLeft})
              </span>
              <div className="space-y-2">
                {Array.from({ length: Math.min(3, spotsLeft) }).map((_, i) => (
                  <div
                    key={`open-slot-${i}`}
                    className="p-3 rounded-2xl bg-[#0B0F0C] border border-dashed border-white/15 flex items-center justify-between"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full bg-[#141A15] border border-dashed border-white/20 flex items-center justify-center text-[#A5B0A6]">
                        <UserPlus className="w-4 h-4 text-[#A5B0A6]" />
                      </div>
                      <div>
                        <span className="text-xs font-semibold text-[#A5B0A6] block">
                          Slot #{spotsJoined + i + 1} Available
                        </span>
                        <span className="text-[10px] text-[#6F7B71]">
                          Invite friends to complete roster
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleShareRosterLink}
                      className="px-3 py-1.5 rounded-xl bg-[#1C241E] hover:bg-[#C8FF2E] hover:text-[#0B0F0C] border border-white/10 text-[11px] font-bold text-[#C8FF2E] transition-all press-scale flex items-center gap-1.5"
                    >
                      <Share2 className="w-3 h-3" />
                      <span>Invite</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Match Venue & Kickoff Overview */}
          {game && (
            <div className="p-4 rounded-3xl bg-[#141A15] border border-white/5 space-y-2 text-xs">
              <span className="text-[10px] font-bold text-[#A5B0A6] uppercase tracking-wider block">
                Match Schedule & Venue
              </span>
              <div className="flex items-center gap-2 text-[#F4F7F0]">
                <Calendar className="w-3.5 h-3.5 text-[#C8FF2E]" />
                <span>
                  {game.date} • {game.time}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[#A5B0A6]">
                <MapPin className="w-3.5 h-3.5 text-[#C8FF2E]" />
                <span className="truncate">{game.locationName}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
