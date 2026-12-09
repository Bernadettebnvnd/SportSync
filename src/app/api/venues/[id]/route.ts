import { NextResponse } from 'next/server';
import { createAdminClient, createServerClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { isMissingColumnError, extractMissingColumn } from '@/lib/auth/serverAuth';
import { resolveAuthenticatedUser, verifyVenueOwnership, isValidUuid } from '@/lib/auth/venueAuth';
import { sortVenuePhotos } from '@/lib/utils/venueDetails';
import { VenuePhoto } from '@/types';

async function fetchVenuePhotosSafe(
  client: NonNullable<ReturnType<typeof createAdminClient> | ReturnType<typeof createServerClient>>,
  venueId: string
): Promise<VenuePhoto[]> {
  const { data, error } = await client
    .from('venue_photos')
    .select('*')
    .eq('venue_id', venueId)
    .order('is_cover', { ascending: false })
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });

  if (error) {
    const msg = error.message || '';
    if (error.code === '42P01' || error.code === 'PGRST205' || msg.includes('relation') || msg.includes('schema cache')) {
      return [];
    }
    console.warn('[venues/[id]] venue_photos query notice:', error.message);
    return [];
  }

  return sortVenuePhotos((data as VenuePhoto[]) || []);
}

async function fetchVenueReviewStatsSafe(
  client: NonNullable<ReturnType<typeof createAdminClient> | ReturnType<typeof createServerClient>>,
  venueId: string
): Promise<{ rating: number | null; review_count: number }> {
  const { data, error } = await client
    .from('reviews')
    .select('rating')
    .eq('venue_id', venueId);

  if (error || !Array.isArray(data) || data.length === 0) {
    return { rating: null, review_count: 0 };
  }

  const validRatings = data
    .map((row: { rating?: unknown }) => (typeof row.rating === 'number' ? row.rating : Number(row.rating)))
    .filter((val) => Number.isFinite(val) && val > 0);

  if (validRatings.length === 0) {
    return { rating: null, review_count: 0 };
  }

  const sum = validRatings.reduce((acc, r) => acc + r, 0);
  return {
    rating: Number((sum / validRatings.length).toFixed(1)),
    review_count: validRatings.length,
  };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: 'Venue ID or slug is required.' }, { status: 400 });
    }

    if (!isSupabaseConfigured) {
      return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 500 });
    }

    const db = createAdminClient() || createServerClient();
    if (!db) {
      return NextResponse.json({ error: 'Database client unavailable.' }, { status: 500 });
    }

    const query = db.from('venues').select('*, courts(*)');
    const { data: venue, error } = isValidUuid(id)
      ? await query.eq('id', id).maybeSingle()
      : await query.eq('slug', id).maybeSingle();

    if (error) {
      console.error('[GET /api/venues/[id]] Query failed:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!venue) {
      return NextResponse.json({ error: 'Facility not found.' }, { status: 404 });
    }

    const [photos, reviewStats] = await Promise.all([
      fetchVenuePhotosSafe(db, venue.id),
      fetchVenueReviewStatsSafe(db, venue.id),
    ]);
    const paymentExtra = (venue.payment_info || {}) as Record<string, unknown>;
    const rateInfo =
      (typeof venue.rate_info === 'string' && venue.rate_info) ||
      (typeof paymentExtra.rate_info === 'string' && paymentExtra.rate_info) ||
      null;
    const courtRules =
      (typeof venue.court_rules === 'string' && venue.court_rules) ||
      (typeof paymentExtra.court_rules === 'string' && paymentExtra.court_rules) ||
      null;

    const syncedImages =
      photos.length > 0
        ? photos.map((p) => p.public_url)
        : Array.isArray(venue.images)
        ? venue.images
        : [];

    return NextResponse.json({
      success: true,
      venue: {
        ...venue,
        rating: reviewStats.rating,
        review_count: reviewStats.review_count,
        rate_info: rateInfo,
        court_rules: courtRules,
        photos,
        images: syncedImages,
      },
    });
  } catch (err: unknown) {
    console.error('[GET /api/venues/[id]] Unexpected error:', err);
    const msg = err instanceof Error ? err.message : 'Failed to fetch facility.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await resolveAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json(
        { error: 'Authentication required to update facility details.' },
        { status: 401 }
      );
    }

    if (!isSupabaseConfigured) {
      return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 500 });
    }

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json(
        { error: 'Server admin client is unavailable. Please configure SUPABASE_SERVICE_ROLE_KEY.' },
        { status: 500 }
      );
    }

    const { id: venueId } = await context.params;
    if (!isValidUuid(venueId)) {
      return NextResponse.json({ error: 'A valid facility UUID is required.' }, { status: 400 });
    }

    const ownership = await verifyVenueOwnership(admin, venueId, user.id, user.auth_id);
    if (!ownership.authorized) {
      return NextResponse.json(
        { error: ownership.error || 'Forbidden' },
        { status: ownership.status || 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const {
      name,
      description,
      address,
      city,
      operating_hours,
      amenities,
      featured_sports,
      payment_info,
      rate_info,
      court_rules,
    } = (body || {}) as Record<string, unknown>;

    const mergedPaymentInfo: Record<string, unknown> = {
      ...(ownership.venue?.payment_info || {}),
      ...(payment_info && typeof payment_info === 'object' ? (payment_info as Record<string, unknown>) : {}),
    };

    if (typeof rate_info === 'string') {
      mergedPaymentInfo.rate_info = rate_info.trim();
    }
    if (typeof court_rules === 'string') {
      mergedPaymentInfo.court_rules = court_rules.trim();
    }

    const updatePayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
      payment_info: mergedPaymentInfo,
    };

    if (typeof name === 'string') {
      const trimmedName = name.trim();
      if (!trimmedName) {
        return NextResponse.json({ error: 'Facility name cannot be empty.' }, { status: 400 });
      }
      updatePayload.name = trimmedName;
    }
    if (typeof description === 'string') {
      updatePayload.description = description.trim();
    }
    if (typeof address === 'string' && address.trim()) {
      updatePayload.address = address.trim();
    }
    if (typeof city === 'string' && city.trim()) {
      updatePayload.city = city.trim();
    }
    if (operating_hours && typeof operating_hours === 'object') {
      updatePayload.operating_hours = operating_hours;
    }
    if (Array.isArray(amenities)) {
      updatePayload.amenities = amenities
        .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
        .map((a) => a.trim());
    }
    if (Array.isArray(featured_sports) && featured_sports.length > 0) {
      updatePayload.featured_sports = featured_sports;
    }
    if (typeof rate_info === 'string') {
      updatePayload.rate_info = rate_info.trim() || null;
    }
    if (typeof court_rules === 'string') {
      updatePayload.court_rules = court_rules.trim() || null;
    }

    let { data: updatedVenue, error: updateErr } = await admin
      .from('venues')
      .update(updatePayload)
      .eq('id', venueId)
      .select('*, courts(*)')
      .single();

    // Schema resilience: strip unmigrated columns (e.g., rate_info / court_rules) while keeping them in payment_info
    while (updateErr && isMissingColumnError(updateErr)) {
      const missing = extractMissingColumn(updateErr);
      if (missing && missing in updatePayload) {
        delete updatePayload[missing];
      } else {
        delete updatePayload.rate_info;
        delete updatePayload.court_rules;
      }

      const retry = await admin
        .from('venues')
        .update(updatePayload)
        .eq('id', venueId)
        .select('*, courts(*)')
        .single();
      updatedVenue = retry.data;
      updateErr = retry.error;
      if (updatedVenue || !isMissingColumnError(updateErr)) break;
    }

    if (updateErr || !updatedVenue) {
      console.error('[PATCH /api/venues/[id]] Update failed:', updateErr);
      return NextResponse.json(
        { error: updateErr?.message || 'Failed to update facility.' },
        { status: 500 }
      );
    }

    const [photos, reviewStats] = await Promise.all([
      fetchVenuePhotosSafe(admin, venueId),
      fetchVenueReviewStatsSafe(admin, venueId),
    ]);
    const finalRateInfo =
      (typeof updatedVenue.rate_info === 'string' && updatedVenue.rate_info) ||
      (typeof mergedPaymentInfo.rate_info === 'string' && mergedPaymentInfo.rate_info) ||
      null;
    const finalCourtRules =
      (typeof updatedVenue.court_rules === 'string' && updatedVenue.court_rules) ||
      (typeof mergedPaymentInfo.court_rules === 'string' && mergedPaymentInfo.court_rules) ||
      null;

    return NextResponse.json({
      success: true,
      venue: {
        ...updatedVenue,
        rating: reviewStats.rating,
        review_count: reviewStats.review_count,
        rate_info: finalRateInfo,
        court_rules: finalCourtRules,
        photos,
        images: photos.length > 0 ? photos.map((p) => p.public_url) : updatedVenue.images || [],
      },
    });
  } catch (err: unknown) {
    console.error('[PATCH /api/venues/[id]] Unexpected error:', err);
    const msg = err instanceof Error ? err.message : 'Failed to update facility.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
