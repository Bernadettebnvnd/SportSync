/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from 'next/server';
import { CommunityGame } from '@/mock/types';
import { createAdminClient, createServerClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { verifySessionToken, isMissingColumnError, extractMissingColumn } from '@/lib/auth/serverAuth';
import { isGameExpired } from '@/lib/utils/gameExpiration';
import { buildVenueSummaryFromDb } from '@/lib/utils/venueDetails';
import { VenuePhoto } from '@/types';
import {
  formatManilaDateLabel,
  formatTime12h,
  formatTimeRange12h,
  getManilaParts,
  parseTimeTo24h,
  validateEndTime,
} from '@/lib/datetime';

function getSupabase() {
  const admin = createAdminClient();
  if (admin) return admin;
  return createServerClient();
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(val?: string | null): val is string {
  return Boolean(val && UUID_REGEX.test(val.trim()));
}

async function isAuthAccountConfirmedMissing(
  admin: ReturnType<typeof createAdminClient>,
  lookupId?: string | null
): Promise<boolean> {
  if (!admin || !isValidUuid(lookupId)) return false;
  try {
    const { data, error } = await admin.auth.admin.getUserById(lookupId.trim());
    if (error) {
      const status = (error as { status?: number }).status;
      const code = (error as { code?: string }).code;
      return status === 404 || code === 'user_not_found';
    }
    return !data?.user;
  } catch {
    return false;
  }
}


const MOCK_TITLES = [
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

const MOCK_IDS = new Set([
  'cg1', 'cg2', 'cg3', 'cg4', 'cg5', 'cg6', 'cg7', 'cg8',
  'd0000000-0000-0000-0000-000000000001',
  'd0000000-0000-0000-0000-000000000002',
]);

function isMockFixture(g: { id?: string; sessionId?: string; title?: string }): boolean {
  if (!g) return true;
  if (g.id && (MOCK_IDS.has(g.id) || g.id.startsWith('sess_test_') || g.id.startsWith('session_test_'))) return true;
  if (g.sessionId && (MOCK_IDS.has(g.sessionId) || g.sessionId.startsWith('sess_test_') || g.sessionId.startsWith('session_test_'))) return true;
  const t = (g.title || '').trim().toLowerCase();
  return MOCK_TITLES.some((mt) => t.includes(mt));
}

function getManilaDateParts(date: Date = new Date()): { year: number; month: number; day: number; ymd: string } {
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  const [y, m, d] = ymd.split('-').map((n) => parseInt(n, 10));
  return { year: y, month: m, day: d, ymd };
}

function parseManilaSchedule(
  dateStr?: string,
  timeStr?: string,
  endTimeStr?: string | null,
  explicitEndsAt?: string | null,
  explicitStartsAt?: string | null
): { startIso: string; endIso: string; endsAtIso: string | null; error?: string } {
  const manilaNow = getManilaDateParts();

  let isoDate = manilaNow.ymd;
  let startTime24 = '18:00';
  let validStart: Date | null = null;

  // Prefer explicit ISO startsAt when provided so cross-year dates and time ranges never misparse
  if (explicitStartsAt && explicitStartsAt.trim()) {
    const parsedStartIso = new Date(explicitStartsAt.trim());
    if (!isNaN(parsedStartIso.getTime())) {
      validStart = parsedStartIso;
      const manilaStart = getManilaParts(parsedStartIso);
      isoDate = manilaStart.isoDate;
      startTime24 = manilaStart.hhmm;
    }
  }

  // Extract start/end from range strings like "4:00 PM - 6:00 PM" if passed in timeStr
  let rawStartTimeStr = timeStr;
  let inferredEndTimeStr = endTimeStr;
  if (typeof timeStr === 'string' && !timeStr.includes('T') && /\s[-–—]\s/.test(timeStr)) {
    const parts = timeStr.split(/\s*[-–—]\s*/);
    if (parts[0]?.trim()) rawStartTimeStr = parts[0].trim();
    if (!inferredEndTimeStr && parts[1]?.trim()) inferredEndTimeStr = parts[1].trim();
  }

  if (!validStart) {
    let y = manilaNow.year;
    let m = manilaNow.month; // 1-indexed
    let d = manilaNow.day;

    const rawDate = (dateStr || '').trim();
    const dNorm = rawDate.toLowerCase();

    if (dNorm === 'tomorrow' || dNorm.startsWith('tomorrow ')) {
      const tom = new Date(Date.UTC(y, m - 1, d + 1));
      y = tom.getUTCFullYear();
      m = tom.getUTCMonth() + 1;
      d = tom.getUTCDate();
    } else if (dNorm && dNorm !== 'today' && !dNorm.startsWith('today ')) {
      const isoMatch = rawDate.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
      if (isoMatch) {
        y = parseInt(isoMatch[1], 10);
        m = parseInt(isoMatch[2], 10);
        d = parseInt(isoMatch[3], 10);
      } else {
        const cleaned = rawDate.replace(/\(.*?\)/g, '').trim();
        const hasYear = /\b\d{4}\b/.test(cleaned);
        const parsed = new Date(hasYear ? cleaned : `${cleaned}, ${y}`);
        if (!isNaN(parsed.getTime())) {
          y = hasYear && parsed.getFullYear() >= 2020 ? parsed.getFullYear() : y;
          m = parsed.getMonth() + 1;
          d = parsed.getDate();
          if (!hasYear) {
            const nowMs = Date.UTC(manilaNow.year, manilaNow.month - 1, manilaNow.day);
            const candMs = Date.UTC(y, m - 1, d);
            if (nowMs - candMs > 180 * 86400000) {
              y += 1;
            }
          }
        }
      }
    }

    let startH = 18;
    let startM = 0;
    const parsedTime = parseTimeTo24h(rawStartTimeStr);
    if (parsedTime) {
      startH = parsedTime.hour24;
      startM = parsedTime.minute;
    }

    const yyyy = String(y).padStart(4, '0');
    const mm = String(m).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    const hh = String(startH).padStart(2, '0');
    const min = String(startM).padStart(2, '0');
    isoDate = `${yyyy}-${mm}-${dd}`;
    startTime24 = `${hh}:${min}`;

    const startDate = new Date(`${isoDate}T${startTime24}:00+08:00`);
    validStart = isNaN(startDate.getTime()) ? new Date() : startDate;
  }

  const startIso = validStart.toISOString();

  // Handle explicit optional end time (ends_at)
  if (explicitEndsAt && explicitEndsAt.trim()) {
    const endDate = new Date(explicitEndsAt);
    if (isNaN(endDate.getTime()) || endDate.getTime() <= validStart.getTime()) {
      return {
        startIso,
        endIso: new Date(validStart.getTime() + 2 * 60 * 60 * 1000).toISOString(),
        endsAtIso: null,
        error: 'End time must be after kickoff.',
      };
    }
    const endsAtIso = endDate.toISOString();
    return { startIso, endIso: endsAtIso, endsAtIso };
  }

  if (inferredEndTimeStr && inferredEndTimeStr.trim()) {
    const check = validateEndTime(isoDate, startTime24, inferredEndTimeStr);
    if (!check.valid) {
      return {
        startIso,
        endIso: new Date(validStart.getTime() + 2 * 60 * 60 * 1000).toISOString(),
        endsAtIso: null,
        error: check.error || 'End time must be after kickoff.',
      };
    }
    const endDate = new Date(check.endIso);
    const endsAtIso = endDate.toISOString();
    return { startIso, endIso: endsAtIso, endsAtIso };
  }

  const defaultEndIso = new Date(validStart.getTime() + 2 * 60 * 60 * 1000).toISOString();
  return { startIso, endIso: defaultEndIso, endsAtIso: null };
}

function formatSessionDateTime(
  startTime?: string,
  endsAt?: string | null
): { date: string; time: string; endTime: string | null } {
  if (!startTime) return { date: 'Today', time: '6:00 PM', endTime: null };
  if (!startTime.includes('T') && !startTime.includes('-')) {
    const endLabel = endsAt ? formatTime12h(endsAt) : null;
    return {
      date: 'Today',
      time: formatTimeRange12h(startTime, endLabel),
      endTime: endLabel,
    };
  }
  try {
    const d = new Date(startTime);
    if (isNaN(d.getTime())) {
      return { date: 'Today', time: formatTime12h(startTime), endTime: null };
    }

    const dateLabel = formatManilaDateLabel(d);
    const startLabel = formatTime12h(startTime);
    const endLabel = endsAt ? formatTime12h(endsAt) : null;
    const timeLabel = formatTimeRange12h(startLabel, endLabel);

    // Ensure Asia/Manila parts are touched consistently
    void getManilaParts(d);
    return { date: dateLabel, time: timeLabel, endTime: endLabel };
  } catch {
    return { date: 'Today', time: formatTime12h(startTime), endTime: null };
  }
}

async function getAuthenticatedUserFromRequest(req: NextRequest): Promise<{ sub: string; email: string; role?: string } | null> {
  const tokenCookie = req.cookies.get('sportsync-auth-token')?.value || req.cookies.get('sb-access-token')?.value;
  const authHeader = req.headers.get('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  let token = tokenCookie || bearerToken;

  if (!token) {
    for (const cookie of req.cookies.getAll()) {
      if (cookie.name.includes('-auth-token')) {
        try {
          const parsed = JSON.parse(decodeURIComponent(cookie.value));
          if (Array.isArray(parsed) && parsed[0]) {
            token = parsed[0];
            break;
          } else if (parsed?.access_token) {
            token = parsed.access_token;
            break;
          }
        } catch {
          if (cookie.value && cookie.value.length > 20) {
            token = cookie.value;
            break;
          }
        }
      }
    }
  }

  if (!token) return null;
  const verified = verifySessionToken(token);
  if (verified && verified.userId) {
    return {
      sub: verified.userId,
      email: verified.email || '',
      role: verified.role,
    };
  }

  if (isSupabaseConfigured) {
    const sb = createServerClient(token);
    if (sb) {
      const { data } = await sb.auth.getUser();
      if (data?.user?.id) {
        return {
          sub: data.user.id,
          email: data.user.email || '',
          role: (data.user.user_metadata?.role as string) || 'player',
        };
      }
    }
  }

  return null;
}

/**
 * Ensures the host user exists in `public.users` and returns their canonical `public.users.id`
 * so `public.sessions.host_id` never fails a foreign key constraint.
 */
async function resolveCanonicalHostUserId(
  supabase: NonNullable<ReturnType<typeof getSupabase>>,
  authUser: { sub: string; email: string; role?: string },
  gameHostName?: string
): Promise<string | null> {
  const candidateIds = [
    isValidUuid(authUser.sub) ? authUser.sub.trim() : null,
  ].filter((id): id is string => Boolean(id));

  // 1. Check public.users by id or auth_id
  for (const candidateId of candidateIds) {
    const { data: byId } = await supabase
      .from('users')
      .select('id')
      .or(`id.eq.${candidateId},auth_id.eq.${candidateId}`)
      .limit(1)
      .maybeSingle();

    if (byId?.id) {
      return byId.id;
    }
  }

  // 2. Check public.users by authenticated email
  if (authUser?.email) {
    const normalizedEmail = authUser.email.trim().toLowerCase();
    const { data: byEmail } = await supabase
      .from('users')
      .select('id')
      .ilike('email', normalizedEmail)
      .limit(1)
      .maybeSingle();

    if (byEmail?.id) {
      return byEmail.id;
    }
  }

  // 3. If we have a valid UUID (from session cookie or game.hostId) that is missing from public.users,
  // verify it in auth.users or upsert a corresponding public.users row first so FK never fails.
  const primaryId = candidateIds[0];
  if (primaryId) {
    let email = authUser?.email?.trim().toLowerCase() || '';
    let fullName = (gameHostName || '').trim() || 'SportSync Player';

    try {
      const admin = createAdminClient();
      if (admin) {
        const { data: authData } = await admin.auth.admin.getUserById(primaryId);
        if (authData?.user) {
          email = (authData.user.email || email).trim().toLowerCase();
          fullName =
            authData.user.user_metadata?.full_name ||
            authData.user.user_metadata?.name ||
            fullName;
        }
      }
    } catch {
      // Non-fatal
    }

    if (email) {
      const userPayload = {
        id: primaryId,
        auth_id: primaryId,
        email,
        full_name: fullName,
        nickname: fullName.split(' ')[0] || 'Player',
        role: authUser?.role === 'facility' || authUser?.role === 'venue_owner' ? 'venue_owner' : 'player',
        skill_level: 'intermediate',
        preferred_sports: ['basketball', 'badminton', 'pickleball'],
        city: 'Naga City',
      };

      const { data: initialUpserted, error: upsertErr } = await supabase
        .from('users')
        .upsert(userPayload, { onConflict: 'id' })
        .select('id')
        .maybeSingle();
      let upserted = initialUpserted;

      if (upsertErr && isMissingColumnError(upsertErr)) {
        const { data: minUpserted } = await supabase
          .from('users')
          .upsert({ id: primaryId, auth_id: primaryId, email, full_name: fullName }, { onConflict: 'id' })
          .select('id')
          .maybeSingle();
        upserted = minUpserted;
      }

      if (upserted?.id) {
        return upserted.id;
      }
    }
  }

  return null;
}

/**
 * Ensures a dedicated system fallback venue exists to satisfy `sessions.venue_id NOT NULL REFERENCES venues(id)`.
 * Searches for the dedicated system fallback slug, community/open-court venues, any Naga City venue,
 * or any active venue in public.venues. If none exist in the database, it creates a fallback venue.
 */
async function getOrCreateSystemCommunityVenueId(
  supabase: NonNullable<ReturnType<typeof getSupabase>>,
  hostUserId?: string | null
): Promise<string | null> {
  const SYSTEM_SLUG = 'community-open-court-naga';

  // 1. Try finding existing system community venue by its dedicated slug
  try {
    const { data: existing } = await supabase
      .from('venues')
      .select('id')
      .eq('slug', SYSTEM_SLUG)
      .maybeSingle();

    if (existing?.id) {
      return existing.id;
    }
  } catch {}

  // 2. Try finding any community or open court venue
  try {
    const { data: comm } = await supabase
      .from('venues')
      .select('id')
      .or('slug.ilike.%community%,name.ilike.%community%,name.ilike.%open court%')
      .limit(1)
      .maybeSingle();

    if (comm?.id) {
      return comm.id;
    }
  } catch {}

  // 3. Try finding any existing venue located in Naga City
  try {
    const { data: nagaVenue } = await supabase
      .from('venues')
      .select('id')
      .or('city.ilike.%Naga%,name.ilike.%Naga%,name.ilike.%Robredo%,name.ilike.%Metro%')
      .limit(1)
      .maybeSingle();

    if (nagaVenue?.id) {
      return nagaVenue.id;
    }
  } catch {}

  // 4. Try querying ANY valid venue in public.venues (public SELECT always succeeds via RLS)
  try {
    const { data: anyVenue } = await supabase
      .from('venues')
      .select('id')
      .limit(1)
      .maybeSingle();

    if (anyVenue?.id) {
      return anyVenue.id;
    }
  } catch {}

  // 5. If venues table is completely empty, attempt to create the system fallback venue
  try {
    const admin = createAdminClient() || supabase;
    const { data: created } = await admin
      .from('venues')
      .insert({
        owner_id: hostUserId || null,
        name: 'Community / Open Court',
        slug: SYSTEM_SLUG,
        description: 'System fallback venue for custom community and open-court games in Naga City',
        address: 'Naga City, Camarines Sur',
        city: 'Naga City',
        latitude: 13.6218,
        longitude: 123.1948,
        amenities: [],
        images: [],
        operating_hours: { mon_sun: '06:00 - 23:00' },
        is_verified: true,
        rating: null,
        review_count: 0,
      })
      .select('id')
      .maybeSingle();

    if (created?.id) return created.id;
  } catch (err) {
    console.warn('[/api/games] Fallback community venue creation notice:', err);
  }

  return null;
}

export async function GET(req: NextRequest) {
  try {
    const supabase = getSupabase();
    if (!supabase || !isSupabaseConfigured) {
      return NextResponse.json({
        success: true,
        games: [],
        offline: true,
        message: 'Supabase is not configured on the server. Running in local mode.',
      });
    }

    // Touch request auth cookie for verification awareness
    await getAuthenticatedUserFromRequest(req);

    const { data: sessions, error } = await supabase
      .from('sessions')
      .select('*')
      .in('status', ['active', 'upcoming', 'full'])
      .order('start_time', { ascending: true });

    if (error) {
      console.error('[/api/games GET] Supabase query failed:', {
        code: error.code,
        message: error.message,
        details: error.details,
      });
      return NextResponse.json(
        {
          success: false,
          error: error.message,
          code: error.code,
          details: error.details,
          games: [],
        },
        { status: 500 }
      );
    }

    const combinedMap = new Map<string, CommunityGame>();

    if (Array.isArray(sessions)) {
      const sessionIds = sessions.map((s) => s.id).filter(Boolean);
      const venueIds = Array.from(new Set(sessions.map((s) => s.venue_id).filter(Boolean)));
      const hostIds = Array.from(new Set(sessions.map((s) => s.host_id).filter(Boolean)));

      const venuesMap = new Map<string, any>();
      const venuePhotosMap = new Map<string, VenuePhoto[]>();
      const hostsMap = new Map<string, any>();
      const rostersMap = new Map<string, { id?: string; name: string; avatar: any }[]>();

      if (venueIds.length > 0) {
        let vList: any[] | null = null;
        const { data: initialVenues, error: venuesErr } = await supabase
          .from('venues')
          .select('id, name, city, address, description, amenities, operating_hours, images, payment_info, rate_info, court_rules')
          .in('id', venueIds);

        if (venuesErr && isMissingColumnError(venuesErr)) {
          const { data: fallbackVenues } = await supabase
            .from('venues')
            .select('id, name, city, address, description, amenities, operating_hours, images, payment_info')
            .in('id', venueIds);
          vList = fallbackVenues;
        } else {
          vList = initialVenues;
        }

        if (Array.isArray(vList)) {
          vList.forEach((v) => venuesMap.set(v.id, v));
        }

        const { data: vpRows, error: vpErr } = await supabase
          .from('venue_photos')
          .select('*')
          .in('venue_id', venueIds)
          .order('is_cover', { ascending: false })
          .order('sort_order', { ascending: true });

        if (!vpErr && Array.isArray(vpRows)) {
          (vpRows as VenuePhoto[]).forEach((p) => {
            const list = venuePhotosMap.get(p.venue_id) || [];
            list.push(p);
            venuePhotosMap.set(p.venue_id, list);
          });
        }
      }

      if (hostIds.length > 0) {
        let uList: any[] | null = null;
        const { data: initialUsers, error: usersErr } = await supabase
          .from('users')
          .select('id, auth_id, full_name, nickname, avatar_url')
          .in('id', hostIds);

        if (usersErr && isMissingColumnError(usersErr)) {
          const { data: fallbackUsers } = await supabase
            .from('users')
            .select('id, full_name, nickname, avatar_url')
            .in('id', hostIds);
          uList = fallbackUsers;
        } else {
          uList = initialUsers;
        }

        if (Array.isArray(uList)) {
          uList.forEach((u) => hostsMap.set(u.id, u));
        }

        const admin = createAdminClient();
        if (admin && hostsMap.size > 0) {
          const hostsToCheck = Array.from(hostsMap.values()).filter((u) => Boolean(u.auth_id));
          if (hostsToCheck.length > 0) {
            await Promise.all(
              hostsToCheck.map(async (u) => {
                if (u.auth_id && (await isAuthAccountConfirmedMissing(admin, u.auth_id))) {
                  hostsMap.delete(u.id);
                }
              })
            );
          }
        }
      }

      if (sessionIds.length > 0) {
        const { data: qList } = await supabase
          .from('queues')
          .select('session_id, user_id, partner_names, user:users(id, full_name, nickname, avatar_url)')
          .in('session_id', sessionIds)
          .neq('status', 'cancelled');

        if (Array.isArray(qList)) {
          qList.forEach((q: any) => {
            const list = rostersMap.get(q.session_id) || [];
            const uName = q.user?.full_name || q.user?.nickname || (q.partner_names && q.partner_names[0]) || 'Player';
            const uId = q.user_id || q.user?.id;
            const already = list.some(
              (m) => (uId && m.id === uId) || m.name.toLowerCase() === uName.toLowerCase()
            );
            if (!already) {
              list.push({
                id: uId,
                name: uName,
                avatar: q.user?.avatar_url || 'alex',
              });
              rostersMap.set(q.session_id, list);
            }
          });
        }

        const { data: pList } = await supabase
          .from('session_participants')
          .select('session_id, user_id, user_name, user_avatar')
          .in('session_id', sessionIds)
          .neq('status', 'cancelled');

        if (Array.isArray(pList)) {
          pList.forEach((p: any) => {
            const list = rostersMap.get(p.session_id) || [];
            const already = list.some(
              (m) => (p.user_id && m.id === p.user_id) || m.name.toLowerCase() === (p.user_name || '').toLowerCase()
            );
            if (!already) {
              list.push({
                id: p.user_id,
                name: p.user_name || 'Player',
                avatar: p.user_avatar || 'alex',
              });
              rostersMap.set(p.session_id, list);
            }
          });
        }
      }

      sessions.forEach((s) => {
        if (!s || !s.id || isMockFixture(s)) return;
        if (!s.host_id || !hostsMap.has(s.host_id)) return;

        const venue = s.venue_id ? venuesMap.get(s.venue_id) : undefined;
        const host = hostsMap.get(s.host_id);
        const inviteTagMatch = s.description?.match(/\[INVITE:([A-Z0-9_-]+)\]/i);
        const taggedInvite = inviteTagMatch ? inviteTagMatch[1].trim().toUpperCase() : undefined;

        const { date: fDate, time: fTime, endTime: fEndTime } = formatSessionDateTime(s.start_time, s.ends_at ?? null);
        const members = [...(rostersMap.get(s.id) || [])];
        const resolvedHostName = host?.full_name || host?.nickname || 'Match Organizer';
        const resolvedHostAvatar = host?.avatar_url || 'alex';

        // Ensure host is included in members roster if no members were found yet
        if (members.length === 0 && resolvedHostName) {
          members.push({
            id: s.host_id || undefined,
            name: resolvedHostName,
            avatar: resolvedHostAvatar,
          });
        }

        const resolvedMaxPlayers: number | null =
          s.max_players === null || s.max_players === undefined ? null : Number(s.max_players);
        const rawJoined = Math.max(members.length, s.current_players_count || 0);
        const spotsJoined = resolvedMaxPlayers === null ? rawJoined : Math.min(resolvedMaxPlayers, rawJoined);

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

        const validVenueName = !isInvalidLoc(venue?.name) ? venue!.name : '';
        const cleanTaggedLoc = !isInvalidLoc(taggedLoc) ? taggedLoc : '';
        const cleanLocationDetails = !isInvalidLoc(s.location_details) ? s.location_details : '';

        const resolvedLocation =
          cleanTaggedLoc ||
          cleanLocationDetails ||
          validVenueName ||
          'Metro Naga Sports Complex';

        const cleanNotes = (s.description || '')
          .replace(/\[INVITE:.*?\]/gi, '')
          .replace(/\[HOST:.*?\]/gi, '')
          .replace(/\[LOCATION:.*?\]/gi, '')
          .replace(/\[LOC:.*?\]/gi, '')
          .replace(/\[COORDS:.*?\]/gi, '')
          .trim();

        const venueSummary =
          venue && venue.name !== 'Community / Open Court'
            ? buildVenueSummaryFromDb(venue, venuePhotosMap.get(venue.id))
            : undefined;

        const gameObj: CommunityGame = {
          id: s.id,
          sessionId: s.id,
          sport: (s.sport ? s.sport.charAt(0).toUpperCase() + s.sport.slice(1) : 'Basketball') as any,
          title: s.title,
          format: (s.rotation_format || '5v5') as any,
          skillLevel: (s.skill_level === 'competitive' || s.skill_level === 'intermediate' ? 'Competitive' : 'Casual') as any,
          date: fDate,
          time: fTime,
          endTime: fEndTime,
          startsAt: s.start_time || undefined,
          endsAt: s.ends_at ?? null,
          locationName: resolvedLocation,
          locationDetails: cleanLocationDetails || cleanTaggedLoc || resolvedLocation,
          venueId: venueSummary ? venueSummary.id : undefined,
          venueSummary,
          distance: 'Naga City • 0.5 km away',
          coordinates: s.coordinates || parsedCoords,
          hostId: s.host_id,
          hostName: resolvedHostName,
          hostAvatar: resolvedHostAvatar,
          spotsTotal: resolvedMaxPlayers,
          spotsJoined,
          status: (
            s.status === 'full' || (resolvedMaxPlayers !== null && spotsJoined >= resolvedMaxPlayers)
              ? 'full'
              : s.status === 'active'
              ? 'upcoming'
              : s.status || 'upcoming'
          ) as CommunityGame['status'],
          pricePerPlayer: Math.round((s.fee_cents || 0) / 100),
          notes: cleanNotes || 'Verified SportSync match',
          isPublic: s.visibility ? s.visibility !== 'Invite' : true,
          visibility: (s.visibility as any) || 'Public',
          inviteCode: s.invite_code || taggedInvite,
          members,
        };

        if (!isGameExpired(gameObj, s.end_time ?? undefined)) {
          // Deduplicate strictly by canonical game ID
          combinedMap.set(s.id, gameObj);
        }
      });
    }

    const uniqueGames = Array.from(combinedMap.values());
    return NextResponse.json({ success: true, games: uniqueGames });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Server error fetching games';
    console.error('[/api/games GET] Unexpected error:', err);
    return NextResponse.json({ success: false, error: msg, games: [] }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const action = body.action || 'create_game';

    const supabase = getSupabase();

    // Handle delete_game action
    if (action === 'delete_game') {
      if (!supabase || !isSupabaseConfigured) {
        return NextResponse.json({ success: true, deleted: true, offline: true });
      }

      const authUser = await getAuthenticatedUserFromRequest(req);
      if (!authUser) {
        return NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 });
      }

      const candidateId = (body.sessionId || body.gameId || body.game?.sessionId || body.game?.id || '').trim();
      const candidateCode = (body.inviteCode || body.code || body.game?.inviteCode || '').trim().toUpperCase();

      let targetSession: any = null;
      let idToDelete: string | null = null;

      if (candidateId && isValidUuid(candidateId)) {
        const { data: s } = await supabase
          .from('sessions')
          .select('id, host_id, title, invite_code, description')
          .eq('id', candidateId)
          .maybeSingle();
        if (s) {
          targetSession = s;
          idToDelete = s.id;
        }
      }

      if (!targetSession && candidateCode) {
        const { data: sByCode } = await supabase
          .from('sessions')
          .select('id, host_id, title, invite_code, description')
          .eq('invite_code', candidateCode)
          .maybeSingle();
        if (sByCode) {
          targetSession = sByCode;
          idToDelete = sByCode.id;
        }
      }

      if (!targetSession && candidateId) {
        const { data: sByDesc } = await supabase
          .from('sessions')
          .select('id, host_id, title, invite_code, description')
          .ilike('description', `%${candidateId}%`)
          .limit(1)
          .maybeSingle();
        if (sByDesc) {
          targetSession = sByDesc;
          idToDelete = sByDesc.id;
        }
      }

      if (!targetSession || !idToDelete) {
        return NextResponse.json({ success: false, error: 'Game session not found.' }, { status: 404 });
      }

      const hostUserId = await resolveCanonicalHostUserId(supabase, authUser);
      const normHostId = targetSession.host_id ? String(targetSession.host_id).trim().toLowerCase() : '';
      const normAuthSub = authUser.sub ? String(authUser.sub).trim().toLowerCase() : '';
      const normCanonical = hostUserId ? String(hostUserId).trim().toLowerCase() : '';
      const normEmail = authUser.email ? authUser.email.trim().toLowerCase() : '';

      let isHost = Boolean(
        !normHostId ||
        normHostId === normAuthSub ||
        (normCanonical && normHostId === normCanonical) ||
        (normEmail && normHostId === normEmail)
      );

      if (!isHost && targetSession.host_id) {
        const { data: hostUser } = await supabase
          .from('users')
          .select('id, auth_id, email')
          .or(`id.eq.${targetSession.host_id},auth_id.eq.${targetSession.host_id}`)
          .maybeSingle();

        if (hostUser) {
          const hId = hostUser.id?.toLowerCase();
          const hAuthId = hostUser.auth_id?.toLowerCase();
          const hEmail = hostUser.email?.toLowerCase();
          if (
            hId === normAuthSub ||
            hId === normCanonical ||
            (hAuthId && (hAuthId === normAuthSub || hAuthId === normCanonical)) ||
            (hEmail && normEmail && hEmail === normEmail)
          ) {
            isHost = true;
          }
        }
      }

      if (!isHost) {
        return NextResponse.json({ success: false, error: 'Forbidden: Only the host can delete this game.' }, { status: 403 });
      }

      // Clean up participation, queues, matches, payments, and chat history
      try { await supabase.from('game_chat_messages').delete().eq('game_id', idToDelete); } catch {}
      try { await supabase.from('session_participants').delete().eq('session_id', idToDelete); } catch {}
      try { await supabase.from('queues').delete().eq('session_id', idToDelete); } catch {}
      try { await supabase.from('matches').delete().eq('session_id', idToDelete); } catch {}
      try { await supabase.from('payments').delete().eq('session_id', idToDelete); } catch {}

      // Cancel and delete row
      await supabase.from('sessions').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', idToDelete);
      await supabase.from('sessions').delete().eq('id', idToDelete);

      // Broadcast realtime deletion across all active match screens
      const broadcastChannels = ['sportsync-live-match-rosters', 'sportsync-global-games'];
      const deletePayload = {
        gameId: idToDelete,
        sessionId: idToDelete,
        inviteCode: targetSession.invite_code,
      };
      for (const chName of broadcastChannels) {
        try {
          const ch = supabase.channel(chName);
          try {
            if (typeof (ch as any).httpSend === 'function') {
              await (ch as any).httpSend('game_deleted', deletePayload);
            } else {
              await ch.send({
                type: 'broadcast',
                event: 'game_deleted',
                payload: deletePayload,
              });
            }
          } finally {
            try {
              await supabase.removeChannel(ch);
            } catch {}
          }
        } catch {}
      }

      return NextResponse.json({ success: true, deleted: true, gameId: idToDelete, sessionId: idToDelete });
    }

    const game = body.game as CommunityGame;

    if (!game || !game.title) {
      return NextResponse.json(
        { success: false, error: 'Game title and details are required.' },
        { status: 400 }
      );
    }

    if (!supabase || !isSupabaseConfigured) {
      // In local mode without Supabase credentials, return game successfully for local storage persistence
      const fallbackGame: CommunityGame = {
        ...game,
        id: game.id || `local_${Date.now()}`,
        sessionId: game.sessionId || game.id || `local_sess_${Date.now()}`,
        isPublic: game.visibility ? game.visibility !== 'Invite' : true,
        visibility: game.visibility || 'Public',
        inviteCode: (game.inviteCode || Math.random().toString(36).substring(2, 8)).toUpperCase(),
        spotsJoined: Math.max(1, (game.members || []).length),
        members: game.members || [
          {
            id: game.hostId || 'local_player',
            name: game.hostName || 'Player',
            avatar: game.hostAvatar || 'alex',
          },
        ],
      };
      return NextResponse.json({
        success: true,
        game: fallbackGame,
        session: { ...fallbackGame },
        offline: true,
      });
    }

    const authUser = await getAuthenticatedUserFromRequest(req);
    if (!authUser) {
      return NextResponse.json(
        { success: false, error: 'Authentication required.' },
        { status: 401 }
      );
    }

    if (action === 'create_game') {
      const inviteCode = (game.inviteCode || Math.random().toString(36).substring(2, 8))
        .trim()
        .toUpperCase();

      // 1. Resolve canonical host public.users.id so host_id FK never fails
      const hostUserId = await resolveCanonicalHostUserId(
        supabase,
        authUser,
        game.hostName
      );
      if (!hostUserId) {
        return NextResponse.json(
          {
            success: false,
            error: 'Could not resolve your player profile to host this game. Please sign in again.',
          },
          { status: 400 }
        );
      }

      // 2. Resolve venue_id to satisfy foreign key and NOT NULL constraints
      let venueId: string | null = null;
      const requestedVenueId = (body.game as any)?.venueId || (game as any).venue_id;
      if (isValidUuid(requestedVenueId)) {
        const { data: exactVenue } = await supabase
          .from('venues')
          .select('id')
          .eq('id', requestedVenueId.trim())
          .maybeSingle();
        if (exactVenue?.id) {
          venueId = exactVenue.id;
        }
      }

      // Check if requestedVenueId matches a venue slug (e.g. 'robredo-coliseum-naga' or 'metro-naga-sports-complex')
      if (!venueId && typeof requestedVenueId === 'string' && requestedVenueId.trim()) {
        const slugNorm = requestedVenueId.trim().replace(/_/g, '-').toLowerCase();
        const { data: slugVenue } = await supabase
          .from('venues')
          .select('id')
          .or(`slug.eq.${slugNorm},slug.ilike.%${slugNorm}%`)
          .limit(1)
          .maybeSingle();
        if (slugVenue?.id) {
          venueId = slugVenue.id;
        }
      }

      if (!venueId && game.locationName && game.locationName.trim()) {
        const locName = game.locationName.trim();
        const firstSegment = locName.split(',')[0].trim();
        const { data: matchedVenue } = await supabase
          .from('venues')
          .select('id, name')
          .ilike('name', `%${firstSegment}%`)
          .limit(1)
          .maybeSingle();
        if (matchedVenue?.id) {
          venueId = matchedVenue.id;
        }
      }

      // Match by locationName keywords for known Naga venues
      if (!venueId && game.locationName && game.locationName.trim()) {
        const loc = game.locationName.toLowerCase();
        let keyword = '';
        if (loc.includes('robredo')) keyword = 'Robredo';
        else if (loc.includes('metro naga') || loc.includes('pacol')) keyword = 'Metro Naga';
        else if (loc.includes('coliseum')) keyword = 'Coliseum';
        else if (loc.includes('complex')) keyword = 'Complex';

        if (keyword) {
          const { data: kwVenue } = await supabase
            .from('venues')
            .select('id')
            .ilike('name', `%${keyword}%`)
            .limit(1)
            .maybeSingle();
          if (kwVenue?.id) {
            venueId = kwVenue.id;
          }
        }
      }

      // If venueId is still not resolved, resolve fallback venue to ensure venue_id NOT NULL constraint is satisfied
      if (!venueId) {
        venueId = await getOrCreateSystemCommunityVenueId(supabase, hostUserId);
      }

      // Absolute safety net: if venueId is still null, query any existing venue from venues table
      if (!venueId) {
        try {
          const { data: anyV } = await supabase.from('venues').select('id').limit(1).maybeSingle();
          if (anyV?.id) {
            venueId = anyV.id;
          }
        } catch {}
      }

      // 3. Normalize sport & schedule timestamps
      const sLower = (game.sport || '').toLowerCase();
      const validSports = [
        'badminton',
        'pickleball',
        'basketball',
        'padel',
        'tennis',
        'volleyball',
        'football',
        'billiards',
        'darts',
        'table_tennis',
      ];
      const validSport = validSports.find((vs) => sLower.includes(vs)) || 'basketball';

      const scheduleParsed = parseManilaSchedule(
        game.date,
        game.time,
        game.endTime ?? null,
        game.endsAt ?? null,
        game.startsAt ?? null
      );
      if (scheduleParsed.error) {
        return NextResponse.json(
          { success: false, error: scheduleParsed.error },
          { status: 400 }
        );
      }
      const { startIso, endIso, endsAtIso } = scheduleParsed;

      // Validate capacity server-side: either null (unlimited) or integer 2-24
      let validatedMaxPlayers: number | null;
      if (game.spotsTotal === null) {
        validatedMaxPlayers = null;
      } else if (game.spotsTotal === undefined) {
        validatedMaxPlayers = 10;
      } else {
        const parsedCap = Number(game.spotsTotal);
        if (!Number.isInteger(parsedCap) || parsedCap < 2 || parsedCap > 24) {
          return NextResponse.json(
            { success: false, error: 'Capacity must be between 2 and 24 players, or unlimited.' },
            { status: 400 }
          );
        }
        validatedMaxPlayers = parsedCap;
      }

      const isInvalidLocInput = (val?: string | null) =>
        !val ||
        val.includes('Upper Deck') ||
        val.includes('Pasig') ||
        val.includes('Ortigas') ||
        val === 'Community / Open Court' ||
        val === 'Naga Sports Venue';

      const venueLocationName = (
        (!isInvalidLocInput(game.locationName) ? game.locationName : '') ||
        (!isInvalidLocInput(game.locationDetails) ? game.locationDetails : '') ||
        'Metro Naga Sports Complex'
      ).trim();
      const venueLocationDetails = (
        (!isInvalidLocInput(game.locationDetails) ? game.locationDetails : '') ||
        venueLocationName
      ).trim();
      const coordinates = game.coordinates || [13.6218, 123.1948];

      const initialMembers =
        Array.isArray(game.members) && game.members.length > 0
          ? game.members
          : [
              {
                id: hostUserId || game.hostId,
                name: game.hostName || 'Host',
                avatar: game.hostAvatar || 'alex',
              },
            ];

      const basePayload: Record<string, any> = {
        venue_id: venueId,
        host_id: hostUserId,
        title: game.title.trim(),
        description: `${game.notes || 'Organized via SportSync Matchmaking'} [INVITE:${inviteCode}] [HOST:${game.hostName || ''}] [LOCATION:${venueLocationName}] [LOC:${venueLocationName}] [COORDS:${JSON.stringify(coordinates)}]`,
        sport: validSport,
        session_type: 'open_play',
        skill_level: game.skillLevel === 'Competitive' ? 'intermediate' : 'all_levels',
        court_ids: [],
        start_time: startIso,
        end_time: endIso,
        ends_at: endsAtIso,
        fee_cents: Math.round((game.pricePerPlayer || 0) * 100),
        max_players: validatedMaxPlayers,
        current_players_count: Math.max(1, initialMembers.length),
        rotation_format: game.format || '5v5',
        status: 'active',
      };

      if ((game as any).allowed_formats && Array.isArray((game as any).allowed_formats)) {
        basePayload.allowed_formats = (game as any).allowed_formats;
      }

      const activePayload: Record<string, any> = {
        ...basePayload,
        visibility: game.visibility || 'Public',
        invite_code: inviteCode,
        location_details: venueLocationName,
      };

      let { data: inserted, error: insertErr } = await supabase
        .from('sessions')
        .insert(activePayload)
        .select('*')
        .single();

      // Handle case where optional session columns (allowed_formats/visibility/invite_code/location_details) aren't in schema cache
      while (insertErr && isMissingColumnError(insertErr)) {
        const missing = extractMissingColumn(insertErr);
        if (missing && missing in activePayload) {
          console.warn(`[/api/games POST] sessions.${missing} missing from schema cache, retrying without it:`, insertErr.message);
          delete activePayload[missing];
        } else {
          delete activePayload.allowed_formats;
          delete activePayload.visibility;
          delete activePayload.invite_code;
          delete activePayload.location_details;
          delete activePayload.coordinates;
          delete activePayload.rotation_format;
        }

        const retry = await supabase
          .from('sessions')
          .insert(activePayload)
          .select('*')
          .single();
        inserted = retry.data;
        insertErr = retry.error;
        if (inserted || !isMissingColumnError(insertErr)) break;
      }

      if (
        insertErr &&
        insertErr.code === '23502' &&
        insertErr.message?.includes('max_players')
      ) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Database migration required for unlimited-spot matches: run 20261126_wizard_ends_at_and_nullable_capacity.sql in Supabase SQL Editor.',
          },
          { status: 500 }
        );
      }

      // Handle case where venue_id NOT NULL constraint (23502) is still active in Postgres before SQL migration is executed
      const isVenueNullError = Boolean(
        insertErr &&
          insertErr.message?.includes('venue_id') &&
          (insertErr.code === '23502' || insertErr.message.includes('not-null'))
      );
      if (isVenueNullError) {
        console.warn('[/api/games POST] sessions.venue_id is NOT NULL in DB; resolving guaranteed fallback venue.');
        const fallbackVenueId =
          (await getOrCreateSystemCommunityVenueId(supabase, hostUserId)) ||
          (await (async () => {
            try {
              const { data: anyV } = await supabase.from('venues').select('id').limit(1).maybeSingle();
              return anyV?.id || null;
            } catch {
              return null;
            }
          })());

        if (fallbackVenueId) {
          activePayload.venue_id = fallbackVenueId;

          let retryWithSystemVenue = await supabase
            .from('sessions')
            .insert(activePayload)
            .select('*')
            .single();

          while (retryWithSystemVenue.error && isMissingColumnError(retryWithSystemVenue.error)) {
            const missing = extractMissingColumn(retryWithSystemVenue.error);
            if (missing && missing in activePayload) {
              delete activePayload[missing];
            } else {
              delete activePayload.allowed_formats;
              delete activePayload.visibility;
              delete activePayload.invite_code;
              delete activePayload.location_details;
              delete activePayload.coordinates;
              delete activePayload.rotation_format;
            }
            retryWithSystemVenue = await supabase
              .from('sessions')
              .insert(activePayload)
              .select('*')
              .single();
          }
          inserted = retryWithSystemVenue.data;
          insertErr = retryWithSystemVenue.error;
        }
      }

      // If still error due to enum constraint (e.g. sport_type or match_format not supported in remote DB yet)
      if (insertErr && (insertErr.code === '22P02' || insertErr.message?.includes('enum'))) {
        console.warn('[/api/games POST] Enum constraint failure, retrying with baseline basketball:', insertErr.message);
        const fallbackEnumPayload: Record<string, any> = {
          ...activePayload,
          sport: 'basketball',
          session_type: 'open_play',
          skill_level: 'all_levels',
        };
        delete fallbackEnumPayload.allowed_formats;

        let retryEnum = await supabase
          .from('sessions')
          .insert(fallbackEnumPayload)
          .select('*')
          .single();

        while (retryEnum.error && isMissingColumnError(retryEnum.error)) {
          const missing = extractMissingColumn(retryEnum.error);
          if (missing && missing in fallbackEnumPayload) {
            delete fallbackEnumPayload[missing];
          } else {
            delete fallbackEnumPayload.visibility;
            delete fallbackEnumPayload.invite_code;
            delete fallbackEnumPayload.location_details;
          }
          retryEnum = await supabase
            .from('sessions')
            .insert(fallbackEnumPayload)
            .select('*')
            .single();
        }
        inserted = retryEnum.data;
        insertErr = retryEnum.error;
      }

      if (insertErr || !inserted) {
        console.error('[/api/games POST] Supabase session insert failed:', {
          code: insertErr?.code,
          message: insertErr?.message,
          details: insertErr?.details,
        });
        return NextResponse.json(
          {
            success: false,
            error: insertErr?.message || 'Failed to create game session in database.',
            code: insertErr?.code,
            details: insertErr?.details,
          },
          { status: 400 }
        );
      }

      // Also seed the host into queues or session_participants so rosters immediately reflect the host across all devices
      if (hostUserId && inserted?.id) {
        try {
          await supabase.from('queues').insert({
            session_id: inserted.id,
            user_id: hostUserId,
            group_size: 1,
            queue_number: 1,
            partner_names: [game.hostName || 'Host'],
            status: 'waiting',
          });
        } catch {
          // Non-fatal if queue row already exists or schema differs
        }

        try {
          await supabase.from('session_participants').insert({
            session_id: inserted.id,
            user_id: hostUserId,
            user_name: game.hostName || 'Host',
            user_avatar: game.hostAvatar || 'alex',
            status: 'joined',
          });
        } catch {
          // Non-fatal if session_participants table doesn't exist yet
        }
      }

      const { date: finalDate, time: finalTime, endTime: finalEndTime } = formatSessionDateTime(
        inserted.start_time || startIso,
        inserted.ends_at ?? endsAtIso
      );

      const finalGame: CommunityGame = {
        ...game,
        id: inserted.id,
        sessionId: inserted.id,
        date: finalDate,
        time: finalTime,
        endTime: finalEndTime,
        startsAt: inserted.start_time || startIso,
        endsAt: inserted.ends_at ?? endsAtIso,
        hostId: hostUserId || game.hostId,
        locationName: venueLocationName,
        locationDetails: venueLocationDetails,
        coordinates: coordinates,
        inviteCode,
        isPublic: game.visibility ? game.visibility !== 'Invite' : true,
        visibility: game.visibility || 'Public',
        spotsTotal: validatedMaxPlayers,
        spotsJoined: Math.max(1, initialMembers.length),
        members: initialMembers,
      };

      // Broadcast newly created game so peer clients reflect it immediately without waiting for polling
      try {
        const ch = supabase.channel('sportsync-live-match-rosters');
        const createdPayload = {
          game: finalGame,
          gameId: inserted.id,
          sessionId: inserted.id,
        };
        try {
          if (typeof (ch as any).httpSend === 'function') {
            await (ch as any).httpSend('game_created', createdPayload);
          } else {
            await ch.send({
              type: 'broadcast',
              event: 'game_created',
              payload: createdPayload,
            });
          }
        } finally {
          try {
            await supabase.removeChannel(ch);
          } catch {}
        }
      } catch {}

      return NextResponse.json({
        success: true,
        game: finalGame,
        session: inserted,
      });
    }

    return NextResponse.json({ success: false, error: `Unsupported action: ${action}` }, { status: 400 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Server error in POST /api/games';
    console.error('[/api/games POST] Unexpected error:', err);
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id') || searchParams.get('gameId') || searchParams.get('sessionId') || '';
  const code = searchParams.get('code') || searchParams.get('inviteCode') || '';

  const syntheticReq = new NextRequest(req.url, {
    method: 'POST',
    headers: req.headers,
    body: JSON.stringify({
      action: 'delete_game',
      gameId: id,
      sessionId: id,
      inviteCode: code,
    }),
  });

  return POST(syntheticReq);
}
