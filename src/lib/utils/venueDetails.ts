import { Venue, VenuePhoto } from '@/types';
import { VenuePhotoItem, VenueSummary } from '@/mock/types';
import { formatTime12h } from '@/lib/datetime';

export const FACILITY_AMENITY_OPTIONS: string[] = [
  'Floodlights / LED Lighting',
  'Free Parking',
  'Restrooms & Showers',
  'Air Conditioning',
  'Equipment Rental',
  'Water & Refreshments',
  'Locker Rooms',
  'Pro Shop',
  'Wi-Fi',
  'Spectator Seating',
  'Covered Roof',
  'First Aid Kit',
];

/**
 * Strips internal metadata tags such as `[Owner: ...]` from venue descriptions.
 */
export function cleanVenueDescription(desc?: string | null): string {
  if (!desc || typeof desc !== 'string') return '';
  return desc.replace(/\[Owner:\s*[^\]]+\]/gi, '').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Formats a venue's operating_hours JSONB or string into a readable display string.
 */
export function formatOperatingHours(
  oh?: Venue['operating_hours'] | string | null
): string {
  if (!oh) return '6:00 AM - 11:00 PM Daily';
  if (typeof oh === 'string') return formatTime12h(oh.trim()) || '6:00 AM - 11:00 PM Daily';
  if (typeof oh === 'object') {
    const vals = Object.values(oh)
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => formatTime12h(v) || v);
    if (vals.length > 0) return vals.join(' • ');
  }
  return '6:00 AM - 11:00 PM Daily';
}

/**
 * Sorts raw DB venue_photos cleanly (cover photo first, then sort_order ASC, then created_at ASC).
 */
export function sortVenuePhotos(photos?: VenuePhoto[] | null): VenuePhoto[] {
  if (!Array.isArray(photos) || photos.length === 0) return [];
  return [...photos]
    .filter((p) => Boolean(p && p.public_url))
    .sort((a, b) => {
      if (a.is_cover !== b.is_cover) return a.is_cover ? -1 : 1;
      const orderDiff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });
}

/**
 * Normalizes photos from either `venue.photos` (VenuePhoto[] / VenuePhotoItem[]) or fallback `venue.images` (`string[]`).
 * Never injects placeholder/stock images — returns `[]` when no real photos exist.
 */
export function normalizeVenuePhotos(venue?: {
  photos?: Array<VenuePhoto | VenuePhotoItem> | null;
  images?: string[] | null;
  image?: string | null;
} | null): VenuePhotoItem[] {
  if (!venue) return [];

  if (Array.isArray(venue.photos) && venue.photos.length > 0) {
    const items: VenuePhotoItem[] = [];
    const seenUrls = new Set<string>();

    for (let idx = 0; idx < venue.photos.length; idx++) {
      const p = venue.photos[idx] as VenuePhoto | VenuePhotoItem;
      const url = ('public_url' in p ? p.public_url : p.url) || '';
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);
      items.push({
        id: p.id || `photo_${idx}`,
        url,
        caption: p.caption ?? null,
        sortOrder: 'sort_order' in p ? (p.sort_order ?? idx) : (p.sortOrder ?? idx),
        isCover: 'is_cover' in p ? Boolean(p.is_cover) : Boolean(p.isCover),
      });
    }

    return items.sort((a, b) => {
      if (a.isCover !== b.isCover) return a.isCover ? -1 : 1;
      return a.sortOrder - b.sortOrder;
    });
  }

  const rawUrls: string[] = [];
  if (Array.isArray(venue.images)) {
    for (const img of venue.images) {
      if (typeof img === 'string' && img.trim() && !rawUrls.includes(img.trim())) {
        rawUrls.push(img.trim());
      }
    }
  }
  if (typeof venue.image === 'string' && venue.image.trim() && !rawUrls.includes(venue.image.trim())) {
    rawUrls.push(venue.image.trim());
  }

  return rawUrls.map((url, idx) => ({
    id: `img_${idx}`,
    url,
    caption: null,
    sortOrder: idx,
    isCover: idx === 0,
  }));
}

/**
 * Extracts rate_info and court_rules cleanly from a DB venue (checking top-level columns first, then payment_info fallback).
 */
export function extractVenueDetails(venue: Partial<Venue> | null | undefined): {
  description: string;
  rateInfo: string;
  courtRules: string;
  operatingHours: string;
} {
  if (!venue) {
    return {
      description: '',
      rateInfo: '',
      courtRules: '',
      operatingHours: '06:00 AM - 11:00 PM Daily',
    };
  }
  const paymentExtra = (venue.payment_info || {}) as Record<string, unknown>;
  const rateInfo =
    (typeof venue.rate_info === 'string' && venue.rate_info.trim()) ||
    (typeof paymentExtra.rate_info === 'string' && paymentExtra.rate_info.trim()) ||
    '';
  const courtRules =
    (typeof venue.court_rules === 'string' && venue.court_rules.trim()) ||
    (typeof paymentExtra.court_rules === 'string' && paymentExtra.court_rules.trim()) ||
    '';

  return {
    description: cleanVenueDescription(venue.description),
    rateInfo,
    courtRules,
    operatingHours: formatOperatingHours(venue.operating_hours),
  };
}

/**
 * Builds a compact VenueSummary object for match cards, match details, and invitation previews.
 */
export function buildVenueSummaryFromDb(
  venue: Partial<Venue> & { id: string; name: string },
  photos?: VenuePhoto[]
): VenueSummary {
  const ordered = normalizeVenuePhotos({
    photos: photos && photos.length > 0 ? photos : venue.photos,
    images: venue.images,
  });
  const details = extractVenueDetails(venue);

  return {
    id: venue.id,
    name: venue.name,
    address: venue.address,
    coverPhoto: ordered[0]?.url || null,
    photos: ordered,
    description: details.description,
    amenities: Array.isArray(venue.amenities) ? venue.amenities : [],
    operatingHours: details.operatingHours,
    rateInfo: details.rateInfo || undefined,
    courtRules: details.courtRules || undefined,
  };
}
