'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Building2,
  Camera,
  ChevronLeft,
  ChevronRight,
  Expand,
  X,
} from 'lucide-react';
import type { VenuePhoto } from '@/types';
import type { VenuePhotoItem } from '@/mock/types';
import { normalizeVenuePhotos } from '@/lib/utils/venueDetails';

interface FacilityPhotoGalleryProps {
  venueName: string;
  photos?: Array<VenuePhoto | VenuePhotoItem> | null;
  images?: string[] | null;
  image?: string | null;
  aspectClassName?: string;
  compact?: boolean;
  emptySubtitle?: string;
  className?: string;
}

export function FacilityPhotoGallery({
  venueName,
  photos,
  images,
  image,
  aspectClassName = 'aspect-[16/9] max-h-[260px] sm:max-h-[340px]',
  compact = false,
  emptySubtitle,
  className = '',
}: FacilityPhotoGalleryProps) {
  const normalized = normalizeVenuePhotos({ photos, images, image });
  const [activeIndex, setActiveIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  // Touch swipe tracking
  const touchStartX = useRef<number | null>(null);

  const safeIndex = normalized.length > 0 ? Math.min(activeIndex, normalized.length - 1) : 0;

  const goPrev = useCallback(() => {
    if (normalized.length <= 1) return;
    setActiveIndex((prev) => (prev - 1 + normalized.length) % normalized.length);
  }, [normalized.length]);

  const goNext = useCallback(() => {
    if (normalized.length <= 1) return;
    setActiveIndex((prev) => (prev + 1) % normalized.length);
  }, [normalized.length]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false);
      } else if (e.key === 'ArrowLeft') {
        goPrev();
      } else if (e.key === 'ArrowRight') {
        goNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen, goNext, goPrev]);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null || normalized.length <= 1) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const delta = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(delta) < 36) return;
    if (delta < 0) {
      goNext();
    } else {
      goPrev();
    }
  };

  if (normalized.length === 0) {
    return (
      <div
        className={`relative w-full overflow-hidden rounded-2xl border border-[#243B2E] bg-gradient-to-br from-[#0F2419] via-[#132C1E] to-[#1A3D29] text-white flex flex-col items-center justify-center p-5 text-center ${
          compact ? 'min-h-[120px]' : 'min-h-[160px] sm:min-h-[200px]'
        } ${className}`}
      >
        <div className="w-11 h-11 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center mb-2.5">
          <Building2 className="w-5 h-5 text-[#C8FF2E]" />
        </div>
        <p className="text-sm font-bold text-white truncate max-w-full">
          {venueName}
        </p>
        <p className="text-xs text-white/70 mt-1 max-w-xs">
          {emptySubtitle || 'Facility photos have not been uploaded by the court owner yet.'}
        </p>
      </div>
    );
  }

  const activePhoto = normalized[safeIndex];

  return (
    <div className={`space-y-2.5 ${className}`}>
      {/* Main Interactive Frame */}
      <div
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className={`relative w-full overflow-hidden rounded-2xl bg-[#0F2419] border border-black/10 dark:border-white/10 select-none ${aspectClassName}`}
      >
        <img
          src={activePhoto.url}
          alt={activePhoto.caption || `${venueName} photo ${safeIndex + 1}`}
          onClick={() => setLightboxOpen(true)}
          className="w-full h-full object-cover cursor-zoom-in"
        />

        {/* Gradient scrim for readability */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 via-black/30 to-transparent" />

        {/* Photo counter badge + Lightbox button */}
        <div className="absolute top-3 right-3 flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-sm text-white text-[11px] font-bold">
            <Camera className="w-3 h-3 text-[#C8FF2E]" />
            {safeIndex + 1} / {normalized.length}
          </span>
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            className="min-h-[36px] min-w-[36px] p-2 rounded-full bg-black/65 hover:bg-black/80 text-white backdrop-blur-sm flex items-center justify-center transition-colors"
            aria-label="Open full-screen gallery"
          >
            <Expand className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Cover badge */}
        {activePhoto.isCover && (
          <div className="absolute top-3 left-3">
            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#00A859] text-white text-[10px] font-bold shadow">
              Cover
            </span>
          </div>
        )}

        {/* Caption overlay */}
        {activePhoto.caption && (
          <div className="pointer-events-none absolute bottom-3 left-3 right-3">
            <p className="text-xs font-medium text-white line-clamp-2 drop-shadow">
              {activePhoto.caption}
            </p>
          </div>
        )}

        {/* Prev / Next arrows for 2+ photos */}
        {normalized.length > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goPrev();
              }}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center backdrop-blur-sm transition-colors"
              aria-label="Previous photo"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goNext();
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center backdrop-blur-sm transition-colors"
              aria-label="Next photo"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}
      </div>

      {/* Thumbnail strip (when 2+ photos and not ultra-compact) */}
      {normalized.length > 1 && !compact && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {normalized.map((photo, idx) => {
            const isActive = idx === safeIndex;
            return (
              <button
                key={photo.id || photo.url}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={`relative shrink-0 w-16 h-12 rounded-xl overflow-hidden border-2 transition-all ${
                  isActive
                    ? 'border-[#00A859] ring-2 ring-[#00A859]/25'
                    : 'border-transparent opacity-70 hover:opacity-100'
                }`}
                aria-label={`View photo ${idx + 1}`}
              >
                <img
                  src={photo.url}
                  alt={photo.caption || `${venueName} thumbnail ${idx + 1}`}
                  className="w-full h-full object-cover"
                />
              </button>
            );
          })}
        </div>
      )}

      {/* Fullscreen Lightbox */}
      {lightboxOpen && (
        <div
          className="fixed inset-0 z-[120] bg-black/95 text-white flex flex-col justify-between"
          style={{
            height: '100dvh',
            paddingTop: 'env(safe-area-inset-top)',
            paddingBottom: 'env(safe-area-inset-bottom)',
          }}
        >
          {/* Top Bar */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10 shrink-0">
            <div className="min-w-0">
              <p className="text-sm font-bold text-white truncate">{venueName}</p>
              <p className="text-xs text-white/60">
                Photo {safeIndex + 1} of {normalized.length}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              className="min-h-[44px] min-w-[44px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white shrink-0"
              aria-label="Close gallery"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Main Image */}
          <div
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            className="relative flex-1 flex items-center justify-center px-3 sm:px-12 overflow-hidden"
          >
            <img
              src={activePhoto.url}
              alt={activePhoto.caption || `${venueName} photo ${safeIndex + 1}`}
              className="max-h-full max-w-full object-contain rounded-xl select-none"
            />
            {normalized.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={goPrev}
                  className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 min-h-[48px] min-w-[48px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
                  aria-label="Previous photo"
                >
                  <ChevronLeft className="w-6 h-6" />
                </button>
                <button
                  type="button"
                  onClick={goNext}
                  className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 min-h-[48px] min-w-[48px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
                  aria-label="Next photo"
                >
                  <ChevronRight className="w-6 h-6" />
                </button>
              </>
            )}
          </div>

          {/* Caption & Dots Footer */}
          <div className="px-4 py-3 border-t border-white/10 shrink-0 text-center space-y-2">
            {activePhoto.caption && (
              <p className="text-xs sm:text-sm text-white/90 max-w-xl mx-auto">
                {activePhoto.caption}
              </p>
            )}
            {normalized.length > 1 && (
              <div className="flex items-center justify-center gap-2 overflow-x-auto py-1">
                {normalized.map((photo, idx) => (
                  <button
                    key={photo.id || photo.url}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    className={`shrink-0 w-12 h-9 rounded-lg overflow-hidden border-2 transition-all ${
                      idx === safeIndex
                        ? 'border-[#C8FF2E]'
                        : 'border-transparent opacity-55 hover:opacity-90'
                    }`}
                    aria-label={`Select photo ${idx + 1}`}
                  >
                    <img
                      src={photo.url}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
