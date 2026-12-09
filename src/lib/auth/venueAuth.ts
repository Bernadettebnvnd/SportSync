import { SupabaseClient } from '@supabase/supabase-js';
import { createServerClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { verifySessionToken, serverGetUser, SanitizedUser } from '@/lib/auth/serverAuth';

export function isValidUuid(val?: string | null): val is string {
  return Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));
}

/**
 * Resolves the authenticated user from either Bearer token or auth cookie using `serverAuth.ts`.
 */
export async function resolveAuthenticatedUser(request: Request): Promise<SanitizedUser | null> {
  const authHeader = request.headers.get('authorization') || '';
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const bearerToken = bearerMatch?.[1]?.trim();

  if (bearerToken) {
    const sessionPayload = verifySessionToken(bearerToken);
    if (sessionPayload) {
      const user = await serverGetUser(sessionPayload.userId);
      if (user) return user;
    }

    if (isSupabaseConfigured) {
      const supaClient = createServerClient(bearerToken);
      if (supaClient) {
        const { data: authData } = await supaClient.auth.getUser(bearerToken);
        if (authData?.user?.id) {
          const user = await serverGetUser(authData.user.id);
          if (user) return user;
        }
      }
    }
  }

  const cookieHeader = request.headers.get('cookie') || '';
  const cookiePairs = cookieHeader
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);

  let cookieToken: string | undefined;
  let supabaseJwt: string | undefined;

  for (const pair of cookiePairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) continue;
    const name = pair.slice(0, eqIdx).trim();
    const rawVal = pair.slice(eqIdx + 1).trim();
    if (!rawVal) continue;

    if (name === 'sportsync-auth-token' || name === 'sb-access-token') {
      cookieToken = decodeURIComponent(rawVal);
      if (cookieToken.split('.').length === 3) {
        supabaseJwt = cookieToken;
      }
      break;
    }

    if (name.includes('-auth-token')) {
      try {
        const decoded = decodeURIComponent(rawVal);
        const parsed = JSON.parse(decoded);
        const candidate = Array.isArray(parsed) ? parsed[0] : parsed?.access_token;
        if (typeof candidate === 'string' && candidate.length > 20) {
          if (!cookieToken) cookieToken = candidate;
          if (!supabaseJwt && candidate.split('.').length === 3) {
            supabaseJwt = candidate;
          }
        }
      } catch {
        if (rawVal.length > 20) {
          if (!cookieToken) cookieToken = rawVal;
          if (!supabaseJwt && rawVal.split('.').length === 3) {
            supabaseJwt = rawVal;
          }
        }
      }
    }
  }

  const resolvedCookieToken = cookieToken || supabaseJwt;
  if (resolvedCookieToken) {
    const sessionPayload = verifySessionToken(resolvedCookieToken);
    if (sessionPayload) {
      const user = await serverGetUser(sessionPayload.userId);
      if (user) return user;
    }

    if (isSupabaseConfigured) {
      const jwtToVerify = supabaseJwt || resolvedCookieToken;
      const supaClient = createServerClient(jwtToVerify);
      if (supaClient) {
        const { data: authData } = await supaClient.auth.getUser(jwtToVerify);
        if (authData?.user?.id) {
          const user = await serverGetUser(authData.user.id);
          if (user) return user;
        }
      }
    }
  }

  return null;
}

/**
 * Verifies that `canonicalUserId` (or optional `authUserId`) owns or is authorized staff on `venueId`.
 */
export async function verifyVenueOwnership(
  admin: SupabaseClient,
  venueId: string,
  canonicalUserId: string,
  authUserId?: string | null
): Promise<{
  authorized: boolean;
  venue?: { id: string; owner_id: string | null; name: string; images?: string[] | null; payment_info?: Record<string, unknown> | null };
  status?: number;
  error?: string;
}> {
  const { data: targetVenue, error: venueLookupErr } = await admin
    .from('venues')
    .select('id, owner_id, name, images, payment_info')
    .eq('id', venueId)
    .maybeSingle();

  if (venueLookupErr) {
    console.error('[verifyVenueOwnership] Postgres venue lookup error:', venueLookupErr);
    return { authorized: false, status: 500, error: venueLookupErr.message };
  }

  if (!targetVenue) {
    return { authorized: false, status: 404, error: 'Facility not found.' };
  }

  const candidateIds = Array.from(
    new Set([canonicalUserId, authUserId].filter((id): id is string => isValidUuid(id)))
  );

  if (targetVenue.owner_id && candidateIds.includes(targetVenue.owner_id)) {
    return { authorized: true, venue: targetVenue };
  }

  if (candidateIds.length > 0) {
    const { data: staffRow, error: staffErr } = await admin
      .from('facility_staff')
      .select('id')
      .eq('facility_id', venueId)
      .in('user_id', candidateIds)
      .limit(1)
      .maybeSingle();

    if (staffErr) {
      const msg = staffErr.message || '';
      if (!msg.includes('relation') && !msg.includes('schema cache')) {
        console.error('[verifyVenueOwnership] facility_staff lookup error:', staffErr);
        return { authorized: false, status: 500, error: msg };
      }
    }

    if (staffRow?.id) {
      return { authorized: true, venue: targetVenue };
    }
  }

  return {
    authorized: false,
    status: 403,
    error: 'You are not authorized to manage photos or details for this facility.',
  };
}
