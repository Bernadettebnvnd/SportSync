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
  const cookieMatch =
    cookieHeader.match(/sportsync-auth-token=([^;]+)/) ||
    cookieHeader.match(/sb-access-token=([^;]+)/);
  const cookieToken = cookieMatch?.[1] ? decodeURIComponent(cookieMatch[1].trim()) : undefined;

  if (cookieToken) {
    const sessionPayload = verifySessionToken(cookieToken);
    if (sessionPayload) {
      const user = await serverGetUser(sessionPayload.userId);
      if (user) return user;
    }
  }

  return null;
}

/**
 * Verifies that `canonicalUserId` owns or is authorized staff on `venueId`.
 */
export async function verifyVenueOwnership(
  admin: SupabaseClient,
  venueId: string,
  canonicalUserId: string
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

  if (targetVenue.owner_id === canonicalUserId) {
    return { authorized: true, venue: targetVenue };
  }

  const { data: staffRow, error: staffErr } = await admin
    .from('facility_staff')
    .select('id')
    .eq('facility_id', venueId)
    .eq('user_id', canonicalUserId)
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

  return {
    authorized: false,
    status: 403,
    error: 'You are not authorized to manage photos or details for this facility.',
  };
}
