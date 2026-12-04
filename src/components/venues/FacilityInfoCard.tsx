'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  Camera,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Info,
  MapPin,
  ShieldCheck,
  Tag,
} from 'lucide-react';
import type { Venue } from '@/types';
import type { VenueSummary } from '@/mock/types';
import {
  extractVenueDetails,
  normalizeVenuePhotos,
} from '@/lib/utils/venueDetails';
import { FacilityPhotoGallery } from './FacilityPhotoGallery';

interface FacilityInfoCardProps {
  venue?: Partial<Venue> | null;
  venueSummary?: VenueSummary | null;
  defaultExpanded?: boolean;
  tone?: 'auto' | 'light' | 'dark';
  showVenueLink?: boolean;
  className?: string;
}

export function FacilityInfoCard({
  venue,
  venueSummary,
  defaultExpanded = false,
  tone = 'auto',
  showVenueLink = true,
  className = '',
}: FacilityInfoCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const venueId = venue?.id || venueSummary?.id;
  const venueName = venue?.name || venueSummary?.name;

  if (!venueName) return null;

  const photos = normalizeVenuePhotos(
    venue
      ? { photos: venue.photos, images: venue.images }
      : {
          photos: venueSummary?.photos,
          images: venueSummary?.coverPhoto ? [venueSummary.coverPhoto] : [],
        }
  );

  const details = venue
    ? extractVenueDetails(venue)
    : {
        description: venueSummary?.description || '',
        operatingHours: venueSummary?.operatingHours || '',
        rateInfo: venueSummary?.rateInfo || '',
        courtRules: venueSummary?.courtRules || '',
      };

  const amenities =
    (venue?.amenities && Array.isArray(venue.amenities) ? venue.amenities : null) ??
    venueSummary?.amenities ??
    [];

  const address = venue?.address || venueSummary?.address || '';
  const city = venue?.city || 'Naga City';
  const coverUrl = photos[0]?.url || venueSummary?.coverPhoto || null;

  const hasAnyInfo = Boolean(
    photos.length > 0 ||
      details.description ||
      amenities.length > 0 ||
      details.operatingHours ||
      details.rateInfo ||
      details.courtRules
  );

  if (!hasAnyInfo) return null;

  const containerTone =
    tone === 'dark'
      ? 'bg-[#111914] border-white/10 text-white'
      : tone === 'light'
      ? 'bg-[#FAF9F6] border-[#E5E5E0] text-[#1A1A1A]'
      : 'bg-[#FAF9F6] dark:bg-[#111914] border-[#E5E5E0] dark:border-white/10 text-[#1A1A1A] dark:text-white';

  const mutedTextTone =
    tone === 'dark'
      ? 'text-white/65'
      : tone === 'light'
      ? 'text-[#6B7280]'
      : 'text-[#6B7280] dark:text-white/65';

  const chipTone =
    tone === 'dark'
      ? 'bg-white/10 border-white/10 text-white/90'
      : tone === 'light'
      ? 'bg-white border-[#E5E5E0] text-[#1A1A1A]'
      : 'bg-white dark:bg-white/10 border-[#E5E5E0] dark:border-white/10 text-[#1A1A1A] dark:text-white/90';

  return (
    <div
      className={`rounded-2xl border overflow-hidden transition-all ${containerTone} ${className}`}
    >
      {/* Compact Trigger Row */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full min-h-[56px] p-3 flex items-center justify-between gap-3 text-left hover:opacity-95 transition-opacity"
      >
        <div className="flex items-center gap-3 min-w-0">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={venueName}
              className="w-12 h-12 rounded-xl object-cover shrink-0 border border-black/10 dark:border-white/15"
            />
          ) : (
            <div className="w-12 h-12 rounded-xl bg-[#0F2419] border border-white/15 flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5 text-[#C8FF2E]" />
            </div>
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold truncate max-w-[180px] sm:max-w-[260px]">
                View Venue Photos &amp; Info
              </span>
              {photos.length > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#00A859]/15 text-[#00A859]">
                  <Camera className="w-3 h-3" />
                  {photos.length} {photos.length === 1 ? 'photo' : 'photos'}
                </span>
              )}
            </div>
            <p className={`text-[11px] truncate mt-0.5 ${mutedTextTone}`}>
              {details.description ||
                [details.operatingHours, amenities.slice(0, 2).join(' · ')]
                  .filter(Boolean)
                  .join(' · ') ||
                `${venueName} · ${city}`}
            </p>
          </div>
        </div>

        <span className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center shrink-0">
          {expanded ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
        </span>
      </button>

      {/* Expandable Details */}
      {expanded && (
        <div className="px-3.5 pb-4 pt-2 border-t border-black/5 dark:border-white/10 space-y-3.5">
          {photos.length > 0 && (
            <FacilityPhotoGallery
              venueName={venueName}
              photos={photos}
              aspectClassName="aspect-[16/10] max-h-[220px]"
            />
          )}

          {(address || details.operatingHours) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {address && (
                <div className="flex items-start gap-2">
                  <MapPin className="w-3.5 h-3.5 text-[#00A859] shrink-0 mt-0.5" />
                  <span className={mutedTextTone}>
                    {address}
                    {city ? `, ${city}` : ''}
                  </span>
                </div>
              )}
              {details.operatingHours && (
                <div className="flex items-start gap-2">
                  <Clock className="w-3.5 h-3.5 text-[#00A859] shrink-0 mt-0.5" />
                  <span className={mutedTextTone}>{details.operatingHours}</span>
                </div>
              )}
            </div>
          )}

          {details.description && (
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider opacity-75">
                <Info className="w-3.5 h-3.5 text-[#00A859]" />
                <span>About Facility</span>
              </div>
              <p className={`text-xs leading-relaxed ${mutedTextTone}`}>
                {details.description}
              </p>
            </div>
          )}

          {amenities.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider opacity-75 block">
                Amenities
              </span>
              <div className="flex flex-wrap gap-1.5">
                {amenities.map((amenity) => (
                  <span
                    key={amenity}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${chipTone}`}
                  >
                    {amenity}
                  </span>
                ))}
              </div>
            </div>
          )}

          {details.rateInfo && (
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider opacity-75">
                <Tag className="w-3.5 h-3.5 text-[#00A859]" />
                <span>Rates &amp; Booking Notes</span>
              </div>
              <p className={`text-xs whitespace-pre-line ${mutedTextTone}`}>
                {details.rateInfo}
              </p>
            </div>
          )}

          {details.courtRules && (
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider opacity-75">
                <ShieldCheck className="w-3.5 h-3.5 text-[#00A859]" />
                <span>House Rules</span>
              </div>
              <p className={`text-xs whitespace-pre-line ${mutedTextTone}`}>
                {details.courtRules}
              </p>
            </div>
          )}

          {showVenueLink && venueId && (
            <div className="pt-1">
              <Link
                href={`/venues/${venueId}`}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-xl bg-[#00A859] hover:bg-[#008F4B] text-white text-xs font-bold transition-colors"
              >
                <span>Open Full Venue Page</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
