import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient, createServerClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { resolveAuthenticatedUser, verifyVenueOwnership, isValidUuid } from '@/lib/auth/venueAuth';
import { sortVenuePhotos } from '@/lib/utils/venueDetails';
import { VenuePhoto } from '@/types';

const FACILITY_PHOTOS_BUCKET = 'facility-photos';
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_PHOTOS_PER_VENUE = 6;
const MAX_CAPTION_LENGTH = 140;

function hasValidImageMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 12) return false;
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mime === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function extensionForMime(mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

async function fetchOrderedPhotos(
  client: SupabaseClient,
  venueId: string
): Promise<{ photos: VenuePhoto[]; error?: { message: string; code?: string } }> {
  const { data, error } = await client
    .from('venue_photos')
    .select('*')
    .eq('venue_id', venueId)
    .order('is_cover', { ascending: false })
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });

  if (error) {
    return { photos: [], error: { message: error.message, code: error.code } };
  }

  return { photos: sortVenuePhotos((data as VenuePhoto[]) || []) };
}

async function syncVenueImagesColumn(admin: SupabaseClient, venueId: string): Promise<VenuePhoto[]> {
  const { photos } = await fetchOrderedPhotos(admin, venueId);
  const urls = photos.map((p) => p.public_url);

  const { error: syncErr } = await admin
    .from('venues')
    .update({
      images: urls,
      updated_at: new Date().toISOString(),
    })
    .eq('id', venueId);

  if (syncErr) {
    console.warn('[venue_photos] Failed to sync public.venues.images:', syncErr.message);
  }

  return photos;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: venueId } = await context.params;
    if (!isValidUuid(venueId)) {
      return NextResponse.json({ error: 'Valid facility UUID is required.' }, { status: 400 });
    }

    if (!isSupabaseConfigured) {
      return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 500 });
    }

    const db = createAdminClient() || createServerClient();
    if (!db) {
      return NextResponse.json({ error: 'Database client unavailable.' }, { status: 500 });
    }

    const { photos, error } = await fetchOrderedPhotos(db, venueId);
    if (error) {
      const msg = error.message || '';
      if (error.code === '42P01' || error.code === 'PGRST205' || msg.includes('relation') || msg.includes('schema cache')) {
        return NextResponse.json({ success: true, photos: [] });
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, photos });
  } catch (err: unknown) {
    console.error('[GET /api/venues/[id]/photos] Unexpected error:', err);
    const msg = err instanceof Error ? err.message : 'Failed to fetch facility photos.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await resolveAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json(
        { error: 'Authentication required to upload facility photos.' },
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
      return NextResponse.json({ error: 'Valid facility UUID is required.' }, { status: 400 });
    }

    const ownership = await verifyVenueOwnership(admin, venueId, user.id, user.auth_id);
    if (!ownership.authorized) {
      return NextResponse.json(
        { error: ownership.error || 'Forbidden' },
        { status: ownership.status || 403 }
      );
    }

    const { photos: existingPhotos, error: countErr } = await fetchOrderedPhotos(admin, venueId);
    if (countErr) {
      const msg = countErr.message || '';
      if (countErr.code === '42P01' || countErr.code === 'PGRST205' || msg.includes('relation') || msg.includes('schema cache')) {
        return NextResponse.json(
          { error: 'Database migration required: please run 20261204_facility_photos_and_descriptions.sql in Supabase SQL Editor.' },
          { status: 500 }
        );
      }
      return NextResponse.json({ error: countErr.message }, { status: 500 });
    }

    if (existingPhotos.length >= MAX_PHOTOS_PER_VENUE) {
      return NextResponse.json(
        { error: `Maximum of ${MAX_PHOTOS_PER_VENUE} photos per facility reached. Delete an existing photo first.` },
        { status: 400 }
      );
    }

    const formData = await request.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json({ error: 'Multipart form-data payload is required.' }, { status: 400 });
    }

    const fileEntry = formData.get('file');
    if (!(fileEntry instanceof File)) {
      return NextResponse.json({ error: 'An image file is required.' }, { status: 400 });
    }

    if (!ALLOWED_MIME_TYPES.has(fileEntry.type)) {
      return NextResponse.json(
        { error: 'Unsupported file type. Only JPEG, PNG, and WebP images are allowed.' },
        { status: 400 }
      );
    }

    if (fileEntry.size === 0 || fileEntry.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: 'Image size must be between 1 byte and 5 MB.' },
        { status: 400 }
      );
    }

    const arrayBuffer = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (!hasValidImageMagicBytes(buffer, fileEntry.type)) {
      return NextResponse.json(
        { error: 'Invalid or corrupted image file contents.' },
        { status: 400 }
      );
    }

    const rawCaption = formData.get('caption');
    const caption =
      typeof rawCaption === 'string' && rawCaption.trim()
        ? rawCaption.trim().slice(0, MAX_CAPTION_LENGTH)
        : null;
    const requestedCover = formData.get('isCover') === 'true' || existingPhotos.length === 0;

    const ext = extensionForMime(fileEntry.type);
    const storagePath = `${venueId}/${crypto.randomUUID()}.${ext}`;

    // Upload to Supabase Storage
    let { error: uploadErr } = await admin.storage
      .from(FACILITY_PHOTOS_BUCKET)
      .upload(storagePath, buffer, {
        contentType: fileEntry.type,
        cacheControl: '3600',
        upsert: false,
      });

    // Auto-create public bucket if missing
    if (uploadErr && uploadErr.message?.toLowerCase().includes('not found')) {
      const { error: bucketErr } = await admin.storage.createBucket(FACILITY_PHOTOS_BUCKET, {
        public: true,
        fileSizeLimit: MAX_FILE_BYTES,
        allowedMimeTypes: Array.from(ALLOWED_MIME_TYPES),
      });
      if (!bucketErr) {
        const retryUpload = await admin.storage
          .from(FACILITY_PHOTOS_BUCKET)
          .upload(storagePath, buffer, {
            contentType: fileEntry.type,
            cacheControl: '3600',
            upsert: false,
          });
        uploadErr = retryUpload.error;
      }
    }

    if (uploadErr) {
      console.error('[POST /api/venues/[id]/photos] Storage upload error:', uploadErr);
      return NextResponse.json(
        { error: uploadErr.message || 'Failed to upload image to storage.' },
        { status: 500 }
      );
    }

    const { data: urlData } = admin.storage.from(FACILITY_PHOTOS_BUCKET).getPublicUrl(storagePath);
    const publicUrl = urlData?.publicUrl;
    if (!publicUrl) {
      await admin.storage.from(FACILITY_PHOTOS_BUCKET).remove([storagePath]);
      return NextResponse.json(
        { error: 'Failed to generate public URL for uploaded photo.' },
        { status: 500 }
      );
    }

    // If explicitly setting as cover and existing cover exists, clear existing cover first
    if (requestedCover && existingPhotos.some((p) => p.is_cover)) {
      await admin
        .from('venue_photos')
        .update({ is_cover: false })
        .eq('venue_id', venueId)
        .eq('is_cover', true);
    }

    const maxSort = existingPhotos.reduce((acc, p) => Math.max(acc, p.sort_order ?? 0), -1);

    const { data: insertedPhoto, error: insertErr } = await admin
      .from('venue_photos')
      .insert({
        venue_id: venueId,
        owner_id: user.id,
        storage_path: storagePath,
        public_url: publicUrl,
        caption,
        sort_order: maxSort + 1,
        is_cover: requestedCover,
      })
      .select('*')
      .single();

    if (insertErr || !insertedPhoto) {
      console.error('[POST /api/venues/[id]/photos] DB insert failed, cleaning up storage object:', insertErr);
      await admin.storage.from(FACILITY_PHOTOS_BUCKET).remove([storagePath]);
      return NextResponse.json(
        { error: insertErr?.message || 'Failed to save facility photo record.' },
        { status: 500 }
      );
    }

    const photos = await syncVenueImagesColumn(admin, venueId);

    return NextResponse.json(
      {
        success: true,
        photo: insertedPhoto,
        photos,
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    console.error('[POST /api/venues/[id]/photos] Unexpected error:', err);
    const msg = err instanceof Error ? err.message : 'Failed to upload facility photo.';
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
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    if (!isSupabaseConfigured) {
      return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 500 });
    }

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json(
        { error: 'Server admin client unavailable.' },
        { status: 500 }
      );
    }

    const { id: venueId } = await context.params;
    if (!isValidUuid(venueId)) {
      return NextResponse.json({ error: 'Valid facility UUID is required.' }, { status: 400 });
    }

    const ownership = await verifyVenueOwnership(admin, venueId, user.id, user.auth_id);
    if (!ownership.authorized) {
      return NextResponse.json(
        { error: ownership.error || 'Forbidden' },
        { status: ownership.status || 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { action, photoId, caption, orderedIds } = (body || {}) as {
      action?: 'set_cover' | 'update_caption' | 'reorder';
      photoId?: string;
      caption?: string;
      orderedIds?: string[];
    };

    if (action === 'set_cover') {
      if (!isValidUuid(photoId)) {
        return NextResponse.json({ error: 'Valid photoId is required.' }, { status: 400 });
      }

      const { data: targetPhoto, error: findErr } = await admin
        .from('venue_photos')
        .select('id')
        .eq('id', photoId)
        .eq('venue_id', venueId)
        .maybeSingle();

      if (findErr) {
        return NextResponse.json({ error: findErr.message }, { status: 500 });
      }
      if (!targetPhoto) {
        return NextResponse.json({ error: 'Photo not found for this facility.' }, { status: 404 });
      }

      const { error: clearErr } = await admin
        .from('venue_photos')
        .update({ is_cover: false })
        .eq('venue_id', venueId)
        .eq('is_cover', true);

      if (clearErr) {
        return NextResponse.json({ error: clearErr.message }, { status: 500 });
      }

      const { error: setErr } = await admin
        .from('venue_photos')
        .update({ is_cover: true })
        .eq('id', photoId)
        .eq('venue_id', venueId);

      if (setErr) {
        return NextResponse.json({ error: setErr.message }, { status: 500 });
      }

      const photos = await syncVenueImagesColumn(admin, venueId);
      return NextResponse.json({ success: true, photos });
    }

    if (action === 'update_caption') {
      if (!isValidUuid(photoId)) {
        return NextResponse.json({ error: 'Valid photoId is required.' }, { status: 400 });
      }

      const cleanCaption =
        typeof caption === 'string' && caption.trim()
          ? caption.trim().slice(0, MAX_CAPTION_LENGTH)
          : null;

      const { data: updated, error: capErr } = await admin
        .from('venue_photos')
        .update({ caption: cleanCaption })
        .eq('id', photoId)
        .eq('venue_id', venueId)
        .select('*')
        .maybeSingle();

      if (capErr) {
        return NextResponse.json({ error: capErr.message }, { status: 500 });
      }
      if (!updated) {
        return NextResponse.json({ error: 'Photo not found.' }, { status: 404 });
      }

      const { photos } = await fetchOrderedPhotos(admin, venueId);
      return NextResponse.json({ success: true, photos });
    }

    if (action === 'reorder') {
      if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
        return NextResponse.json({ error: 'orderedIds array is required.' }, { status: 400 });
      }

      for (let idx = 0; idx < orderedIds.length; idx++) {
        const pid = orderedIds[idx];
        if (!isValidUuid(pid)) continue;
        const { error: orderErr } = await admin
          .from('venue_photos')
          .update({ sort_order: idx })
          .eq('id', pid)
          .eq('venue_id', venueId);
        if (orderErr) {
          return NextResponse.json({ error: orderErr.message }, { status: 500 });
        }
      }

      const photos = await syncVenueImagesColumn(admin, venueId);
      return NextResponse.json({ success: true, photos });
    }

    return NextResponse.json({ error: 'Invalid photo update action.' }, { status: 400 });
  } catch (err: unknown) {
    console.error('[PATCH /api/venues/[id]/photos] Unexpected error:', err);
    const msg = err instanceof Error ? err.message : 'Failed to update facility photos.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await resolveAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    if (!isSupabaseConfigured) {
      return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 500 });
    }

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json({ error: 'Server admin client unavailable.' }, { status: 500 });
    }

    const { id: venueId } = await context.params;
    if (!isValidUuid(venueId)) {
      return NextResponse.json({ error: 'Valid facility UUID is required.' }, { status: 400 });
    }

    const ownership = await verifyVenueOwnership(admin, venueId, user.id, user.auth_id);
    if (!ownership.authorized) {
      return NextResponse.json(
        { error: ownership.error || 'Forbidden' },
        { status: ownership.status || 403 }
      );
    }

    const url = new URL(request.url);
    const queryPhotoId = url.searchParams.get('photoId');
    const body = queryPhotoId ? {} : await request.json().catch(() => ({}));
    const photoId = queryPhotoId || (body as { photoId?: string }).photoId;

    if (!isValidUuid(photoId)) {
      return NextResponse.json({ error: 'Valid photoId is required.' }, { status: 400 });
    }

    const { data: targetPhoto, error: findErr } = await admin
      .from('venue_photos')
      .select('*')
      .eq('id', photoId)
      .eq('venue_id', venueId)
      .maybeSingle();

    if (findErr) {
      return NextResponse.json({ error: findErr.message }, { status: 500 });
    }

    if (!targetPhoto) {
      return NextResponse.json({ error: 'Photo not found for this facility.' }, { status: 404 });
    }

    // 1. Delete from Supabase Storage
    if (targetPhoto.storage_path) {
      const { error: removeErr } = await admin.storage
        .from(FACILITY_PHOTOS_BUCKET)
        .remove([targetPhoto.storage_path]);
      if (removeErr) {
        console.warn('[DELETE /api/venues/[id]/photos] Storage removal notice:', removeErr.message);
      }
    }

    // 2. Delete DB row
    const { error: delErr } = await admin
      .from('venue_photos')
      .delete()
      .eq('id', photoId)
      .eq('venue_id', venueId);

    if (delErr) {
      return NextResponse.json({ error: delErr.message }, { status: 500 });
    }

    // 3. Re-index remaining photos and promote cover if the deleted one was cover
    const { photos: remaining } = await fetchOrderedPhotos(admin, venueId);
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i];
      const shouldBeCover = targetPhoto.is_cover ? i === 0 : item.is_cover;
      if (item.sort_order !== i || item.is_cover !== shouldBeCover) {
        await admin
          .from('venue_photos')
          .update({ sort_order: i, is_cover: shouldBeCover })
          .eq('id', item.id)
          .eq('venue_id', venueId);
      }
    }

    const photos = await syncVenueImagesColumn(admin, venueId);
    return NextResponse.json({ success: true, photos });
  } catch (err: unknown) {
    console.error('[DELETE /api/venues/[id]/photos] Unexpected error:', err);
    const msg = err instanceof Error ? err.message : 'Failed to delete facility photo.';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
