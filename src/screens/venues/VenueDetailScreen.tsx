/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useState } from 'react';
import {
  ArrowLeft,
  Star,
  Heart,
  MapPin,
  Clock,
  ShieldCheck,
  Share2,
  Check,
  ArrowRight,
  Sparkles,
  Phone,
  Calendar,
  Layers,
  Info,
  Tag,
} from 'lucide-react';
import { Venue } from '../../mock/types';
import { Button } from '../../design-system/components/Button';
import { APP_CONFIG } from '../../config/appConfig';
import { SportIcon } from '../../illustrations/SportIcons';
import { copyToClipboard } from '../../lib/shareUtils';
import { FacilityPhotoGallery } from '@/components/venues/FacilityPhotoGallery';
import { formatTime12h } from '@/lib/datetime';
import {
  cleanVenueDescription,
  extractVenueDetails,
} from '@/lib/utils/venueDetails';

interface VenueDetailScreenProps {
  venue: Venue;
  onBack: () => void;
  onBookNow: () => void;
}

export const VenueDetailScreen: React.FC<VenueDetailScreenProps> = ({
  venue,
  onBack,
  onBookNow,
}) => {
  const [isFav, setIsFav] = useState(venue?.isFavorite ?? false);
  const [selectedSlot, setSelectedSlot] = useState<string>(venue?.availableSlots?.[0] || '10:00');
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleShareVenue = async () => {
    if (!venue) return;
    const url = typeof window !== 'undefined'
      ? `${window.location.origin}/venues/${venue.id}`
      : `https://sportsync.ph/venues/${venue.id}`;
    const copied = await copyToClipboard(url);
    if (copied) {
      setFeedback('Court venue link copied to clipboard!');
      setTimeout(() => setFeedback(null), 3000);
    }
  };

  if (!venue) {
    return (
      <div className="w-full min-h-[400px] flex flex-col items-center justify-center p-6 text-center space-y-4 bg-[#0B0F0C] text-[#F4F7F0]">
        <p className="text-sm text-[#A5B0A6]">No venue selected or venue unavailable.</p>
        <Button onClick={onBack} variant="secondary">Go Back</Button>
      </div>
    );
  }

  const venueDetails = extractVenueDetails({
    description: venue.description,
    rate_info: venue.rateInfo,
    court_rules: venue.courtRules,
  });

  const hasSlots = venue.availableSlots && venue.availableSlots.length > 0;
  const opHours = venue.operatingHours || '06:00 AM – 11:00 PM Daily';
  const phoneContact =
    venue.phone ||
    ((venue as any).payment_info?.gcash_number) ||
    ((venue as any).paymentInfo?.gcash_number) ||
    '';

  return (
    <div className="w-full flex flex-col bg-[#0B0F0C] text-[#F4F7F0] pb-32 select-none min-h-screen relative">
      {/* Toast Feedback */}
      {feedback && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[700] w-11/12 max-w-sm p-3.5 rounded-2xl bg-[#141A15] border border-white/10 shadow-[0_10px_30px_rgba(0,0,0,0.8)] backdrop-blur-xl flex items-center gap-2.5 animate-in slide-in-from-top-4 duration-200">
          <Check className="w-4 h-4 text-[#C8FF2E] shrink-0 stroke-[3]" />
          <span className="text-xs font-semibold text-[#F4F7F0] flex-1">
            {feedback}
          </span>
        </div>
      )}

      {/* 1. Interactive Facility Photo Gallery + Floating Top Controls */}
      <div className="relative w-full px-3 pt-3">
        <div className="flex items-center justify-between mb-3">
          <button
            onClick={onBack}
            aria-label="Back to court list"
            className="min-w-[44px] min-h-[44px] rounded-full bg-[#1C241E] border border-white/10 text-white flex items-center justify-center hover:bg-[#253027] press-scale"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={handleShareVenue}
              aria-label="Share venue"
              title="Share venue"
              className="min-w-[44px] min-h-[44px] rounded-full bg-[#1C241E] border border-white/10 text-[#C8FF2E] flex items-center justify-center hover:bg-[#253027] transition-all press-scale"
            >
              <Share2 className="w-4 h-4" />
            </button>
            <button
              onClick={() => setIsFav(!isFav)}
              aria-label={isFav ? 'Remove favorite' : 'Add favorite'}
              className={`min-w-[44px] min-h-[44px] rounded-full border border-white/10 flex items-center justify-center transition-all press-scale ${
                isFav ? 'bg-[#FF8FC7] text-[#0B0F0C]' : 'bg-[#1C241E] text-white hover:bg-[#253027]'
              }`}
            >
              <Heart className="w-5 h-5" fill={isFav ? '#0B0F0C' : 'none'} />
            </button>
          </div>
        </div>

        <FacilityPhotoGallery
          venueName={venue.name}
          photos={venue.photos}
          images={venue.images}
          image={venue.image}
          aspectClassName="aspect-[16/10] max-h-[300px]"
        />
      </div>

      <div className="px-5 pt-4 space-y-6">
        {/* 2. Venue Identity & Tags */}
        <div>
          <div className="flex items-center gap-2 mb-2 flex-wrap">
            <span className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#C8FF2E] text-[#0B0F0C] font-display font-bold text-[10px] uppercase tracking-wider">
              <SportIcon sport={venue.sport} size={11} color="#0B0F0C" />
              {venue.sport}
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-[#1C241E] text-[#F4F7F0] text-[10px] font-semibold border border-white/10">
              {venue.surface}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-[#1C241E] text-[#F4F7F0] text-[10px] font-semibold border border-white/10">
              {venue.isIndoor ? 'Indoor Facility' : 'Outdoor Grounds'}
            </span>
            {typeof venue.rating === 'number' && venue.rating > 0 && venue.reviewCount > 0 && (
              <span className="flex items-center gap-1 text-xs text-[#C8FF2E] font-bold ml-auto">
                <Star className="w-3.5 h-3.5 fill-[#C8FF2E]" />
                {venue.rating.toFixed(1)} ({venue.reviewCount}{' '}
                {venue.reviewCount === 1 ? 'review' : 'reviews'})
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <h1 className="font-display font-black text-2xl text-[#F4F7F0] leading-tight">
              {venue.name}
            </h1>
            {venue.isVerified && (
              <span title="Verified Facility" className="text-[#00E599]">
                <ShieldCheck className="w-5 h-5 fill-[#00E599] text-[#0B0F0C]" />
              </span>
            )}
          </div>
          <p className="flex items-center gap-1 text-xs text-[#A5B0A6] mt-1.5">
            <MapPin className="w-3.5 h-3.5 text-[#C8FF2E] shrink-0" />
            <span>{venue.address}</span>
            <span>•</span>
            <span className="text-[#F4F7F0]">{venue.city}</span>
          </p>
        </div>

        {/* 3. Availability Status Ribbon */}
        <div className="p-3.5 rounded-2xl bg-[#141A15] border border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-3 h-3 rounded-full ${
                hasSlots ? 'bg-[#00E599] animate-pulse' : 'bg-slate-500'
              }`}
            />
            <div>
              <h4 className="text-xs font-bold text-[#F4F7F0]">
                {hasSlots ? 'Live Availability: Slots Open Today' : 'Contact Facility for Schedule'}
              </h4>
              <p className="text-[10px] text-[#A5B0A6]">
                {hasSlots ? 'Instant court booking supported' : 'Manual desk verification'}
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-[#C8FF2E]/10 text-[#C8FF2E] text-[10px] font-bold border border-[#C8FF2E]/20">
            {hasSlots ? 'Instant Book' : 'Call Desk'}
          </span>
        </div>

        {/* 4. Registered Playing Areas / Courts (Supabase Relational Data) */}
        {venue.courts && venue.courts.length > 0 && (
          <div className="p-4 rounded-3xl bg-[#141A15] border border-white/5 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-white/5">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#C8FF2E]" />
                <h3 className="font-display font-bold text-xs uppercase tracking-wider text-[#F4F7F0]">
                  Registered Courts ({venue.courts.length})
                </h3>
              </div>
              <span className="text-[10px] text-[#A5B0A6]">Supabase Records</span>
            </div>

            <div className="space-y-2">
              {venue.courts.map((court: any) => (
                <div
                  key={court.id}
                  className="p-3 rounded-2xl bg-[#1C241E] border border-white/5 flex items-center justify-between text-xs"
                >
                  <div>
                    <span className="font-display font-bold text-[#F4F7F0] block">
                      {court.name}
                    </span>
                    <span className="text-[10px] text-[#A5B0A6] block mt-0.5">
                      {court.floor_type || 'Tournament Surface'} • {court.is_indoor ? 'Indoor' : 'Outdoor'}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="font-display font-black text-[#C8FF2E] block">
                      {APP_CONFIG.currency}
                      {court.hourly_rate_cents ? Math.round(court.hourly_rate_cents / 100) : venue.pricePerHour}
                      <span className="text-[10px] text-[#A5B0A6]">/hr</span>
                    </span>
                    <span className="text-[10px] text-[#00E599] font-medium">Available</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 5. Available Schedule Slots */}
        {hasSlots && (
          <div className="p-4 rounded-3xl bg-[#141A15] border border-white/5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-bold text-[#A5B0A6] tracking-wider block">
                Available Time Slots Today
              </span>
              <span className="text-[10px] text-[#C8FF2E] font-semibold">60 min sessions</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {venue.availableSlots.map((slot) => {
                const isSelected = selectedSlot === slot;
                return (
                  <button
                    key={slot}
                    onClick={() => setSelectedSlot(slot)}
                    className={`h-9 px-3.5 rounded-xl text-xs font-bold transition-all border press-scale ${
                      isSelected
                        ? 'bg-[#C8FF2E] text-[#0B0F0C] border-[#C8FF2E] shadow-sm'
                        : 'bg-[#1C241E] text-[#F4F7F0] border-white/10 hover:border-white/20'
                    }`}
                  >
                    {formatTime12h(slot)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 6. Opening Hours, Contact & Amenities */}
        <div className="p-4 rounded-3xl bg-[#141A15] border border-white/5 space-y-3">
          <div className="flex items-center justify-between text-xs pb-3 border-b border-white/5">
            <div className="flex items-center gap-2 text-[#A5B0A6]">
              <Clock className="w-4 h-4 text-[#C8FF2E]" />
              <span>Operating Hours:</span>
            </div>
            <span className="font-bold text-[#F4F7F0] text-right">{opHours}</span>
          </div>

          <div className="flex items-center justify-between text-xs pb-3 border-b border-white/5">
            <div className="flex items-center gap-2 text-[#A5B0A6]">
              <Phone className="w-4 h-4 text-[#C8FF2E]" />
              <span>Direct Desk Line:</span>
            </div>
            {phoneContact ? (
              <a
                href={`tel:${phoneContact}`}
                className="font-bold text-[#C8FF2E] hover:underline"
              >
                {phoneContact}
              </a>
            ) : (
              <span className="text-[#A5B0A6] italic">Not provided</span>
            )}
          </div>

          <div>
            <span className="text-[10px] uppercase font-bold text-[#A5B0A6] tracking-wider block mb-2">
              Facility Amenities
            </span>
            {venue.amenities && venue.amenities.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {venue.amenities.map((am) => (
                  <span
                    key={am}
                    className="px-2.5 py-1 rounded-full bg-[#1C241E] text-[11px] text-[#F4F7F0] border border-white/5 flex items-center gap-1"
                  >
                    <Check className="w-3 h-3 text-[#C8FF2E]" />
                    {am}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#A5B0A6]">Standard facility amenities provided.</p>
            )}
          </div>

          {cleanVenueDescription(venueDetails.description) && (
            <div className="pt-3 border-t border-white/5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] uppercase font-bold text-[#A5B0A6] tracking-wider">
                <Info className="w-3.5 h-3.5 text-[#C8FF2E]" />
                <span>About Facility</span>
              </div>
              <p className="text-xs text-[#D6DFD7] leading-relaxed">
                {cleanVenueDescription(venueDetails.description)}
              </p>
            </div>
          )}

          {venueDetails.rateInfo && (
            <div className="pt-3 border-t border-white/5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] uppercase font-bold text-[#A5B0A6] tracking-wider">
                <Tag className="w-3.5 h-3.5 text-[#C8FF2E]" />
                <span>Rate &amp; Booking Notes</span>
              </div>
              <p className="text-xs text-[#D6DFD7] whitespace-pre-line leading-relaxed">
                {venueDetails.rateInfo}
              </p>
            </div>
          )}

          {venueDetails.courtRules && (
            <div className="pt-3 border-t border-white/5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] uppercase font-bold text-[#A5B0A6] tracking-wider">
                <ShieldCheck className="w-3.5 h-3.5 text-[#C8FF2E]" />
                <span>Court / House Rules</span>
              </div>
              <p className="text-xs text-[#D6DFD7] whitespace-pre-line leading-relaxed">
                {venueDetails.courtRules}
              </p>
            </div>
          )}
        </div>

        {/* 7. "Reserve Your Court" Glass Card */}
        <div className="p-5 rounded-3xl bg-[#141A15]/95 backdrop-blur-xl border border-white/10 space-y-3 shadow-xl">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[10px] uppercase font-bold text-[#A5B0A6] block">
                Standard Verified Rate
              </span>
              <span className="font-display font-black text-2xl text-[#C8FF2E] tabular-nums">
                {APP_CONFIG.currency}{venue.pricePerHour}
              </span>
              <span className="text-xs text-[#A5B0A6]"> / 60 min session</span>
            </div>

            <div className="text-right">
              <span className="text-[10px] font-bold text-[#00E599] bg-[#00E599]/15 px-2.5 py-1 rounded-full border border-[#00E599]/30">
                {venue.courtsCount} {venue.courtsCount === 1 ? 'Court' : 'Courts'} Available
              </span>
            </div>
          </div>

          <div className="pt-2">
            <Button
              variant="pill-arrow"
              onClick={onBookNow}
            >
              Reserve Court Now
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
