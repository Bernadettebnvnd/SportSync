'use client';

import React, { useCallback, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Loader2,
  Pencil,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { VenuePhoto } from '@/types';
import {
  ALLOWED_IMAGE_TYPES,
  MAX_PHOTOS_PER_VENUE,
  MAX_UPLOAD_BYTES,
  compressFacilityImage,
  validateFacilityImageFile,
} from '@/lib/utils/imageCompression';
import { sortVenuePhotos } from '@/lib/utils/venueDetails';
import {
  deleteVenuePhoto,
  updateVenuePhoto,
  uploadVenuePhoto,
} from '@/lib/services/venues';

interface FacilityPhotosManagerProps {
  venueId: string;
  venueName: string;
  initialPhotos: VenuePhoto[];
  onPhotosChange?: (photos: VenuePhoto[]) => void;
}

export function FacilityPhotosManager({
  venueId,
  venueName,
  initialPhotos,
  onPhotosChange,
}: FacilityPhotosManagerProps) {
  const [localPhotosState, setLocalPhotosState] = useState<{
    venueId: string;
    items: VenuePhoto[];
  } | null>(null);
  const photos =
    localPhotosState && localPhotosState.venueId === venueId
      ? localPhotosState.items
      : sortVenuePhotos(initialPhotos);

  const [isDragging, setIsDragging] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [busyPhotoId, setBusyPhotoId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Caption editing state
  const [editingCaptionId, setEditingCaptionId] = useState<string | null>(null);
  const [captionDraft, setCaptionDraft] = useState('');

  // Inline delete confirmation state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const applyUpdatedPhotos = useCallback(
    (next: VenuePhoto[]) => {
      const sorted = sortVenuePhotos(next);
      setLocalPhotosState({ venueId, items: sorted });
      onPhotosChange?.(sorted);
    },
    [onPhotosChange, venueId]
  );

  const handleFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      setErrorMsg(null);
      setStatusMsg(null);

      const remainingSlots = MAX_PHOTOS_PER_VENUE - photos.length;
      if (remainingSlots <= 0) {
        setErrorMsg(
          `Maximum of ${MAX_PHOTOS_PER_VENUE} photos reached. Remove a photo before uploading another.`
        );
        return;
      }

      const toProcess = incoming.slice(0, remainingSlots);
      const skippedOverflow = incoming.length - toProcess.length;

      const validFiles: File[] = [];
      const validationErrors: string[] = [];

      for (const file of toProcess) {
        try {
          validateFacilityImageFile(file);
          validFiles.push(file);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Invalid image file.';
          validationErrors.push(`${file.name}: ${msg}`);
        }
      }

      if (skippedOverflow > 0) {
        validationErrors.push(
          `Only ${remainingSlots} slot${remainingSlots === 1 ? '' : 's'} remaining (max ${MAX_PHOTOS_PER_VENUE}).`
        );
      }

      if (validationErrors.length > 0) {
        setErrorMsg(validationErrors.join(' '));
      }

      if (validFiles.length === 0) return;

      setUploadingCount(validFiles.length);
      let latestPhotos = [...photos];
      let uploadedSuccess = 0;

      for (const rawFile of validFiles) {
        try {
          const compressed = await compressFacilityImage(rawFile);
          if (compressed.size > MAX_UPLOAD_BYTES) {
            setErrorMsg(
              `${rawFile.name} exceeds 5 MB even after compression. Please select a smaller image.`
            );
            continue;
          }

          const res = await uploadVenuePhoto(venueId, compressed, {
            isCover: latestPhotos.length === 0 && uploadedSuccess === 0,
          });
          latestPhotos = res.photos;
          uploadedSuccess += 1;
          applyUpdatedPhotos(latestPhotos);
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Failed to upload photo.';
          setErrorMsg(msg);
        } finally {
          setUploadingCount((prev) => Math.max(0, prev - 1));
        }
      }

      if (uploadedSuccess > 0) {
        setStatusMsg(
          `Uploaded ${uploadedSuccess} photo${uploadedSuccess === 1 ? '' : 's'} to ${venueName}.`
        );
      }

      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    },
    [applyUpdatedPhotos, photos, venueId, venueName]
  );

  const handleSetCover = async (photoId: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusyPhotoId(photoId);
    try {
      const updated = await updateVenuePhoto(venueId, {
        action: 'set_cover',
        photoId,
      });
      applyUpdatedPhotos(updated);
      setStatusMsg('Cover photo updated.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not update cover photo.'
      );
    } finally {
      setBusyPhotoId(null);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= photos.length) return;

    const reordered = [...photos];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    setErrorMsg(null);
    setStatusMsg(null);
    setBusyPhotoId(moved.id);
    try {
      const updated = await updateVenuePhoto(venueId, {
        action: 'reorder',
        orderedIds: reordered.map((p) => p.id),
      });
      applyUpdatedPhotos(updated);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not reorder photos.'
      );
    } finally {
      setBusyPhotoId(null);
    }
  };

  const handleSaveCaption = async (photoId: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusyPhotoId(photoId);
    try {
      const trimmed = captionDraft.trim().slice(0, 140);
      const updated = await updateVenuePhoto(venueId, {
        action: 'update_caption',
        photoId,
        caption: trimmed,
      });
      applyUpdatedPhotos(updated);
      setEditingCaptionId(null);
      setCaptionDraft('');
      setStatusMsg('Caption saved.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not save caption.'
      );
    } finally {
      setBusyPhotoId(null);
    }
  };

  const handleDeletePhoto = async (photoId: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusyPhotoId(photoId);
    try {
      const updated = await deleteVenuePhoto(venueId, photoId);
      applyUpdatedPhotos(updated);
      setConfirmDeleteId(null);
      setStatusMsg('Photo removed.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not delete photo.'
      );
    } finally {
      setBusyPhotoId(null);
    }
  };

  const canUploadMore = photos.length < MAX_PHOTOS_PER_VENUE;

  return (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Camera className="w-4 h-4 text-[#00A859] shrink-0" />
            <h4 className="font-bold text-sm text-[#1A1A1A]">
              Facility Photos
            </h4>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#F3F4F6] text-[#4B5563]">
              {photos.length} / {MAX_PHOTOS_PER_VENUE} photos
            </span>
          </div>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Shown to players across Explore, Venue Details, Match Cards, and Invitations.
          </p>
        </div>

        <button
          type="button"
          disabled={!canUploadMore || uploadingCount > 0}
          onClick={() => fileInputRef.current?.click()}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-bold transition-colors shrink-0 ${
            canUploadMore && uploadingCount === 0
              ? 'bg-[#00A859] hover:bg-[#008F4B] text-white cursor-pointer'
              : 'bg-gray-100 text-gray-400 cursor-not-allowed'
          }`}
        >
          {uploadingCount > 0 ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Uploading ({uploadingCount})...
            </>
          ) : (
            <>
              <ImagePlus className="w-4 h-4" />
              Upload Photos
            </>
          )}
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept={ALLOWED_IMAGE_TYPES.join(',')}
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) {
              void handleFiles(e.target.files);
            }
          }}
        />
      </div>

      {/* Feedback Banners */}
      {errorMsg && (
        <div className="flex items-start justify-between gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          <span className="font-medium leading-relaxed">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="p-1 rounded-lg hover:bg-red-100 text-red-500 shrink-0"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {statusMsg && !errorMsg && (
        <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
          <span className="font-medium">{statusMsg}</span>
          <button
            type="button"
            onClick={() => setStatusMsg(null)}
            className="p-1 rounded-lg hover:bg-emerald-100 text-emerald-600 shrink-0"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Dropzone */}
      {canUploadMore && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer.files?.length) {
              void handleFiles(e.dataTransfer.files);
            }
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`flex flex-col items-center justify-center text-center p-5 rounded-2xl border-2 border-dashed transition-colors cursor-pointer ${
            isDragging
              ? 'border-[#00A859] bg-[#E8F8EF]'
              : 'border-[#E5E7EB] bg-[#FAFAFA] hover:border-[#00A859]/60 hover:bg-[#F3FAF6]'
          }`}
        >
          <Upload className="w-5 h-5 text-[#00A859] mb-1.5" />
          <p className="text-xs font-semibold text-[#1A1A1A]">
            Drag & drop court photos here, or tap to browse
          </p>
          <p className="text-[11px] text-[#6B7280] mt-0.5">
            JPG, PNG or WebP · max 5 MB each · up to {MAX_PHOTOS_PER_VENUE} photos
          </p>
        </div>
      )}

      {/* Photo Grid */}
      {photos.length === 0 ? (
        <div className="p-5 rounded-2xl border border-[#F0F0EC] bg-[#FAF9F6] text-center">
          <p className="text-xs font-semibold text-[#6B7280]">
            No facility photos uploaded yet. Upload your first photo so players can preview your courts.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {photos.map((photo, index) => {
            const isBusy = busyPhotoId === photo.id;
            const isEditingCaption = editingCaptionId === photo.id;
            const isConfirmingDelete = confirmDeleteId === photo.id;

            return (
              <div
                key={photo.id}
                className="rounded-2xl border border-[#E5E7EB] bg-white overflow-hidden flex flex-col shadow-xs"
              >
                {/* Image preview */}
                <div className="relative aspect-[16/10] bg-[#F3F4F6] overflow-hidden">
                  <img
                    src={photo.public_url}
                    alt={photo.caption || `${venueName} photo ${index + 1}`}
                    className="w-full h-full object-cover"
                    loading="lazy"
                  />

                  {/* Cover badge */}
                  <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                    {photo.is_cover ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-[#00A859] text-white shadow">
                        <Star className="w-3 h-3 fill-current" />
                        Cover Photo
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-black/60 text-white">
                        #{index + 1}
                      </span>
                    )}
                  </div>

                  {/* Busy overlay */}
                  {isBusy && (
                    <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                      <Loader2 className="w-6 h-6 text-white animate-spin" />
                    </div>
                  )}
                </div>

                {/* Caption & Actions */}
                <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                  {isEditingCaption ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={captionDraft}
                        maxLength={140}
                        onChange={(e) => setCaptionDraft(e.target.value)}
                        placeholder="e.g. Main indoor court, LED lighting"
                        className="w-full px-2.5 py-2 text-xs rounded-lg border border-[#D1D5DB] focus:outline-none focus:border-[#00A859]"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] text-[#6B7280]">
                          {captionDraft.length}/140
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCaptionId(null);
                              setCaptionDraft('');
                            }}
                            className="px-2.5 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold text-[#6B7280] hover:bg-gray-100"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveCaption(photo.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-lg text-xs font-bold bg-[#00A859] text-white hover:bg-[#008F4B]"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Save
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs text-[#4B5563] line-clamp-2 min-h-[2rem]">
                        {photo.caption ? (
                          photo.caption
                        ) : (
                          <span className="text-[#9CA3AF] italic">
                            No caption added
                          </span>
                        )}
                      </p>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setEditingCaptionId(photo.id);
                          setCaptionDraft(photo.caption || '');
                          setConfirmDeleteId(null);
                        }}
                        className="p-2 min-h-[36px] min-w-[36px] rounded-lg text-[#6B7280] hover:text-[#1A1A1A] hover:bg-gray-100 shrink-0 flex items-center justify-center"
                        title="Edit caption"
                        aria-label="Edit caption"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Inline delete confirm or action toolbar */}
                  {isConfirmingDelete ? (
                    <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 space-y-2">
                      <p className="text-[11px] font-semibold text-red-700">
                        Remove this photo from {venueName}?
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeletePhoto(photo.id)}
                          className="flex-1 min-h-[40px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[40px] px-2.5 rounded-lg bg-white border border-gray-200 text-xs font-semibold text-gray-700"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-[#F3F4F6]">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isBusy || index === 0}
                          onClick={() => void handleMove(index, -1)}
                          className="min-h-[44px] min-w-[40px] px-2 rounded-lg border border-[#E5E7EB] text-[#4B5563] hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center"
                          title="Move left"
                          aria-label="Move photo earlier"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || index === photos.length - 1}
                          onClick={() => void handleMove(index, 1)}
                          className="min-h-[44px] min-w-[40px] px-2 rounded-lg border border-[#E5E7EB] text-[#4B5563] hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center"
                          title="Move right"
                          aria-label="Move photo later"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {!photo.is_cover && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSetCover(photo.id)}
                            className="min-h-[44px] px-2.5 rounded-lg border border-[#00A859]/30 bg-[#E8F8EF] hover:bg-[#D4F3E1] text-[#007A40] text-xs font-bold whitespace-nowrap"
                          >
                            Set as Cover
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setConfirmDeleteId(photo.id);
                            setEditingCaptionId(null);
                          }}
                          className="min-h-[44px] min-w-[44px] px-2.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 flex items-center justify-center"
                          title="Delete photo"
                          aria-label="Delete photo"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
