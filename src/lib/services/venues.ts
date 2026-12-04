import { Venue, Court, SportType, VenuePaymentInfo, VenuePhoto } from '@/types';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import { sortVenuePhotos } from '@/lib/utils/venueDetails';

export interface VenueFilterOptions {
  sport?: SportType | 'all';
  city?: string;
  searchQuery?: string;
  verifiedOnly?: boolean;
}

function isValidUuid(id?: string | null): boolean {
  return Boolean(id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
}

async function getOptionalAccessToken(): Promise<string | null> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || null;
  } catch {
    return null;
  }
}

/**
 * Verifies whether a venue is located in the pilot market: Naga City, Camarines Sur.
 */
export function isNagaVenue(v: Venue): boolean {
  if (!v) return false;
  const c = (v.city || '').toLowerCase();
  const a = (v.address || '').toLowerCase();
  return c.includes('naga') || a.includes('naga') || a.includes('camarines');
}

/**
 * Filter venues locally by sport, city, or search query (strictly scoped to Naga City pilot market).
 */
export function filterVenuesList(venues: Venue[], options: VenueFilterOptions = {}): Venue[] {
  // Enforce Naga City market boundary on all runtime venue discovery
  let result = venues.filter(isNagaVenue);

  if (options.verifiedOnly) {
    result = result.filter((v) => v.is_verified);
  }

  if (options.sport && options.sport !== 'all') {
    result = result.filter((v) => {
      const sportLower = options.sport!.toLowerCase();
      const hasFeatured = v.featured_sports?.some((s) => s.toLowerCase().includes(sportLower));
      const hasCourt = v.courts?.some((c) => c.sport.toLowerCase().includes(sportLower));
      return hasFeatured || hasCourt;
    });
  }

  if (options.city && options.city.trim() && options.city !== 'all' && options.city !== 'All Cities') {
    const c = options.city.trim().toLowerCase();
    result = result.filter((v) => {
      const vCity = (v.city || '').toLowerCase();
      const vAddr = (v.address || '').toLowerCase();
      return vCity.includes(c) || vAddr.includes(c);
    });
  }

  if (options.searchQuery && options.searchQuery.trim()) {
    const q = options.searchQuery.trim().toLowerCase();
    result = result.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.city.toLowerCase().includes(q) ||
        v.address.toLowerCase().includes(q) ||
        v.courts?.some((c) => c.name.toLowerCase().includes(q) || c.sport.toLowerCase().includes(q))
    );
  }

  return result;
}

/**
 * Helper to get user-created venues from local storage when offline or caching.
 */
export function getLocalStoredVenues(): Venue[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem('sportsync_user_venues');
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export function saveLocalStoredVenues(venue: Venue) {
  if (typeof window === 'undefined') return;
  try {
    const existing = getLocalStoredVenues();
    const updated = [venue, ...existing.filter((v) => v.id !== venue.id)];
    localStorage.setItem('sportsync_user_venues', JSON.stringify(updated));
  } catch (err) {
    console.warn('Failed to save venue to localStorage:', err);
  }
}

function enrichVenueWithPhotosAndDetails(
  rawVenue: Venue,
  photosByVenue?: Map<string, VenuePhoto[]>
): Venue {
  const photos = sortVenuePhotos(
    (photosByVenue?.get(rawVenue.id) || rawVenue.photos || []) as VenuePhoto[]
  );
  const paymentExtra = ((rawVenue.payment_info || {}) as unknown) as Record<string, unknown>;
  const rateInfo =
    (typeof rawVenue.rate_info === 'string' && rawVenue.rate_info) ||
    (typeof paymentExtra.rate_info === 'string' && paymentExtra.rate_info) ||
    null;
  const courtRules =
    (typeof rawVenue.court_rules === 'string' && rawVenue.court_rules) ||
    (typeof paymentExtra.court_rules === 'string' && paymentExtra.court_rules) ||
    null;

  const syncedImages =
    photos.length > 0
      ? photos.map((p) => p.public_url)
      : Array.isArray(rawVenue.images)
      ? rawVenue.images
      : [];

  return {
    ...rawVenue,
    rate_info: rateInfo,
    court_rules: courtRules,
    photos,
    images: syncedImages,
  };
}

/**
 * Fetch all venues with their court facilities and ordered photos from Supabase.
 * Returns genuine database or user-created records.
 */
export async function getVenues(options: VenueFilterOptions = {}): Promise<Venue[]> {
  const supabase = getSupabaseClient();
  const localVenues = getLocalStoredVenues();

  if (!supabase || !isSupabaseConfigured) {
    return filterVenuesList(localVenues, options);
  }

  try {
    let query = supabase.from('venues').select('*, courts(*)');

    if (options.verifiedOnly) {
      query = query.eq('is_verified', true);
    }

    if (options.sport && options.sport !== 'all') {
      query = query.contains('featured_sports', [options.sport]);
    }

    // Always scope to Naga City pilot market
    query = query.or('city.ilike.%naga%,address.ilike.%naga%,address.ilike.%camarines%');

    if (options.searchQuery && options.searchQuery.trim()) {
      const q = options.searchQuery.trim();
      query = query.or(`name.ilike.%${q}%,city.ilike.%${q}%,address.ilike.%${q}%`);
    }

    const { data, error } = await query.order('created_at', { ascending: false });

    if (error) {
      console.warn('[Venues] Live Supabase query returned error, using local records:', error.message);
      return filterVenuesList(localVenues, options);
    }

    const rawDbVenues = (data as Venue[]) || [];
    const venueIds = rawDbVenues.map((v) => v.id).filter((id) => isValidUuid(id));
    const photosByVenue = new Map<string, VenuePhoto[]>();

    if (venueIds.length > 0) {
      try {
        const { data: photoRows, error: photoErr } = await supabase
          .from('venue_photos')
          .select('*')
          .in('venue_id', venueIds)
          .order('is_cover', { ascending: false })
          .order('sort_order', { ascending: true });

        if (!photoErr && Array.isArray(photoRows)) {
          for (const row of photoRows as VenuePhoto[]) {
            const list = photosByVenue.get(row.venue_id) || [];
            list.push(row);
            photosByVenue.set(row.venue_id, list);
          }
        }
      } catch {
        // Non-fatal if venue_photos migration is not yet executed
      }
    }

    const dbVenues = rawDbVenues.map((v) => enrichVenueWithPhotosAndDetails(v, photosByVenue));

    // Merge any locally staged user venues so newly created venues always appear
    const combined = [...dbVenues];
    localVenues.forEach((lv) => {
      if (!combined.some((v) => v.id === lv.id || v.name.toLowerCase() === lv.name.toLowerCase())) {
        combined.push(lv);
      }
    });

    return filterVenuesList(combined, options);
  } catch (err) {
    console.warn('[Venues] Exception querying venues:', err);
    return filterVenuesList(localVenues, options);
  }
}

/**
 * Fetch a single venue by its ID or slug, including its playing areas (courts) and photos.
 */
export async function getVenueById(idOrSlug: string): Promise<Venue | null> {
  const supabase = getSupabaseClient();
  const localVenue =
    getLocalStoredVenues().find((v) => isNagaVenue(v) && (v.id === idOrSlug || v.slug === idOrSlug)) ||
    null;

  if (typeof window !== 'undefined') {
    try {
      const apiRes = await fetch(`/api/venues/${encodeURIComponent(idOrSlug)}`, {
        cache: 'no-store',
      });
      if (apiRes.ok) {
        const json = await apiRes.json();
        if (json?.venue) {
          const enriched = enrichVenueWithPhotosAndDetails(json.venue as Venue);
          saveLocalStoredVenues(enriched);
          return enriched;
        }
      }
    } catch {
      // Fall through to direct Supabase client
    }
  }

  if (!supabase || !isSupabaseConfigured) {
    return localVenue;
  }

  try {
    const isUuid = isValidUuid(idOrSlug);

    const query = supabase.from('venues').select('*, courts(*)');
    const { data, error } = isUuid
      ? await query.eq('id', idOrSlug).maybeSingle()
      : await query.eq('slug', idOrSlug).maybeSingle();

    if (error || !data) {
      return localVenue;
    }

    const photosByVenue = new Map<string, VenuePhoto[]>();
    try {
      const { data: photoRows } = await supabase
        .from('venue_photos')
        .select('*')
        .eq('venue_id', data.id)
        .order('is_cover', { ascending: false })
        .order('sort_order', { ascending: true });
      if (Array.isArray(photoRows)) {
        photosByVenue.set(data.id, photoRows as VenuePhoto[]);
      }
    } catch {}

    return enrichVenueWithPhotosAndDetails(data as Venue, photosByVenue);
  } catch {
    return localVenue;
  }
}

/**
 * Fetch all courts belonging to a venue.
 */
export async function getCourtsByVenueId(venueId: string): Promise<Court[]> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    const v = getLocalStoredVenues().find((x) => x.id === venueId);
    return v?.courts || [];
  }

  try {
    const { data, error } = await supabase
      .from('courts')
      .select('*')
      .eq('venue_id', venueId)
      .eq('is_active', true)
      .order('name', { ascending: true });

    if (error) {
      return [];
    }

    return (data as Court[]) || [];
  } catch {
    return [];
  }
}

/**
 * Create a new facility and playing areas in Supabase via authenticated server API.
 */
export async function createVenueWithCourts(
  venueData: Omit<Venue, 'id' | 'courts'> & {
    facility_type?: string;
    booking_mode?: 'instant' | 'inquiry';
  },
  courtsData: Array<Omit<Court, 'id' | 'venue_id'>>
): Promise<{ venue: Venue; courts: Court[] }> {
  const mergedPaymentInfo: VenuePaymentInfo & {
    facility_type?: string;
    booking_mode?: 'instant' | 'inquiry';
  } = {
    ...(venueData.payment_info || { accepts_cash: true }),
    ...(venueData.facility_type ? { facility_type: venueData.facility_type } : {}),
    ...(venueData.booking_mode ? { booking_mode: venueData.booking_mode } : {}),
  };

  const accessToken = await getOptionalAccessToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch('/api/venues', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({
      venue: {
        ...venueData,
        city: 'Naga City',
        payment_info: mergedPaymentInfo,
      },
      courts: courtsData,
    }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.venue) {
    throw new Error(json?.error || 'Failed to save facility to database.');
  }

  const createdVenue = json.venue as Venue;
  const createdCourts = (json.courts as Court[]) || createdVenue.courts || [];
  const finalVenue: Venue = {
    ...createdVenue,
    courts: createdCourts,
  };

  saveLocalStoredVenues(finalVenue);
  return { venue: finalVenue, courts: createdCourts };
}

/**
 * Create a new court for an existing venue in Supabase via authenticated server API.
 */
export async function createCourt(courtData: Omit<Court, 'id'>): Promise<Court> {
  const accessToken = await getOptionalAccessToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch('/api/courts', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(courtData),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.court) {
    throw new Error(json?.error || 'Failed to create court in database.');
  }

  const createdDbCourt = json.court as Court;

  if (typeof window !== 'undefined') {
    try {
      const stored = getLocalStoredVenues();
      const targetVenue = stored.find((v) => v.id === courtData.venue_id);
      if (targetVenue) {
        targetVenue.courts = [
          createdDbCourt,
          ...(targetVenue.courts || []).filter((c) => c.id !== createdDbCourt.id),
        ];
        if (!targetVenue.featured_sports.includes(createdDbCourt.sport)) {
          targetVenue.featured_sports.push(createdDbCourt.sport);
        }
        saveLocalStoredVenues(targetVenue);
      }
    } catch (err) {
      console.warn('Error updating local storage courts:', err);
    }
  }

  return createdDbCourt;
}

/**
 * Update facility profile & pertinent descriptions via authenticated server API.
 */
export async function updateVenueProfile(
  venueId: string,
  updates: Partial<Venue>
): Promise<Venue | null> {
  if (!isValidUuid(venueId)) {
    throw new Error('A valid facility UUID is required.');
  }

  const accessToken = await getOptionalAccessToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch(`/api/venues/${encodeURIComponent(venueId)}`, {
    method: 'PATCH',
    credentials: 'include',
    headers,
    body: JSON.stringify(updates),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.venue) {
    throw new Error(json?.error || `Failed to update facility profile (${res.status}).`);
  }

  const updatedVenue = enrichVenueWithPhotosAndDetails(json.venue as Venue);
  saveLocalStoredVenues(updatedVenue);
  return updatedVenue;
}

/**
 * Fetch ordered photos for a venue.
 */
export async function getVenuePhotos(venueId: string): Promise<VenuePhoto[]> {
  const res = await fetch(`/api/venues/${encodeURIComponent(venueId)}/photos`, {
    cache: 'no-store',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Failed to load venue photos (${res.status}).`);
  }
  return Array.isArray(json.photos) ? (json.photos as VenuePhoto[]) : [];
}

/**
 * Upload a compressed photo to Supabase Storage & register it in venue_photos.
 */
export async function uploadVenuePhoto(
  venueId: string,
  file: File,
  options?: { caption?: string; isCover?: boolean }
): Promise<{ photo: VenuePhoto; photos: VenuePhoto[] }> {
  const accessToken = await getOptionalAccessToken();
  const headers: Record<string, string> = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const formData = new FormData();
  formData.append('file', file);
  if (options?.caption) formData.append('caption', options.caption);
  if (options?.isCover) formData.append('isCover', 'true');

  const res = await fetch(`/api/venues/${encodeURIComponent(venueId)}/photos`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: formData,
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.photo) {
    throw new Error(json?.error || `Photo upload failed (${res.status}).`);
  }

  return {
    photo: json.photo as VenuePhoto,
    photos: Array.isArray(json.photos) ? (json.photos as VenuePhoto[]) : [],
  };
}

/**
 * Update photo metadata (set cover, edit caption, or reorder).
 */
export async function updateVenuePhoto(
  venueId: string,
  payload:
    | { action: 'set_cover'; photoId: string }
    | { action: 'update_caption'; photoId: string; caption: string }
    | { action: 'reorder'; orderedIds: string[] }
): Promise<VenuePhoto[]> {
  const accessToken = await getOptionalAccessToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch(`/api/venues/${encodeURIComponent(venueId)}/photos`, {
    method: 'PATCH',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Failed to update facility photo (${res.status}).`);
  }

  return Array.isArray(json.photos) ? (json.photos as VenuePhoto[]) : [];
}

/**
 * Delete a facility photo and remove its object from Supabase Storage.
 */
export async function deleteVenuePhoto(
  venueId: string,
  photoId: string
): Promise<VenuePhoto[]> {
  const accessToken = await getOptionalAccessToken();
  const headers: Record<string, string> = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch(
    `/api/venues/${encodeURIComponent(venueId)}/photos?photoId=${encodeURIComponent(photoId)}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers,
    }
  );

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Failed to delete facility photo (${res.status}).`);
  }

  return Array.isArray(json.photos) ? (json.photos as VenuePhoto[]) : [];
}

