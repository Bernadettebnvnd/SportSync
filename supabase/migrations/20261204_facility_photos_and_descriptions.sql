-- Migration: Court Owner Facility Photos & Pertinent Descriptions
-- Safe, idempotent migration for SportSync (Naga City Pilot)

-- 1. Extend public.venues with pertinent facility description & detail columns
ALTER TABLE public.venues
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS amenities TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS operating_hours JSONB DEFAULT '{"mon_sun": "06:00 - 23:00"}'::jsonb,
  ADD COLUMN IF NOT EXISTS rate_info TEXT,
  ADD COLUMN IF NOT EXISTS court_rules TEXT,
  ADD COLUMN IF NOT EXISTS images TEXT[] DEFAULT ARRAY[]::TEXT[];

-- 2. Create public.venue_photos table (supports up to 6 ordered photos + cover selection per facility)
CREATE TABLE IF NOT EXISTS public.venue_photos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    venue_id UUID NOT NULL REFERENCES public.venues(id) ON DELETE CASCADE,
    owner_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    storage_path TEXT NOT NULL,
    public_url TEXT NOT NULL,
    caption TEXT,
    sort_order INT NOT NULL DEFAULT 0,
    is_cover BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_venue_photos_venue_order
    ON public.venue_photos(venue_id, is_cover DESC, sort_order ASC, created_at ASC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_venue_photos_single_cover
    ON public.venue_photos(venue_id)
    WHERE is_cover = TRUE;

-- 3. RLS Policies on public.venue_photos
ALTER TABLE public.venue_photos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can view facility photos" ON public.venue_photos;
CREATE POLICY "Public can view facility photos"
    ON public.venue_photos
    FOR SELECT
    USING (true);

DROP POLICY IF EXISTS "Facility owners can insert venue photos" ON public.venue_photos;
CREATE POLICY "Facility owners can insert venue photos"
    ON public.venue_photos
    FOR INSERT
    WITH CHECK (
        EXISTS (
            SELECT 1
            FROM public.users u
            JOIN public.venues v ON v.id = venue_id
            LEFT JOIN public.facility_staff fs ON fs.facility_id = v.id AND fs.user_id = u.id
            WHERE u.auth_id = auth.uid()
              AND (v.owner_id = u.id OR fs.id IS NOT NULL)
        )
    );

DROP POLICY IF EXISTS "Facility owners can update venue photos" ON public.venue_photos;
CREATE POLICY "Facility owners can update venue photos"
    ON public.venue_photos
    FOR UPDATE
    USING (
        EXISTS (
            SELECT 1
            FROM public.users u
            JOIN public.venues v ON v.id = venue_id
            LEFT JOIN public.facility_staff fs ON fs.facility_id = v.id AND fs.user_id = u.id
            WHERE u.auth_id = auth.uid()
              AND (v.owner_id = u.id OR fs.id IS NOT NULL)
        )
    );

DROP POLICY IF EXISTS "Facility owners can delete venue photos" ON public.venue_photos;
CREATE POLICY "Facility owners can delete venue photos"
    ON public.venue_photos
    FOR DELETE
    USING (
        EXISTS (
            SELECT 1
            FROM public.users u
            JOIN public.venues v ON v.id = venue_id
            LEFT JOIN public.facility_staff fs ON fs.facility_id = v.id AND fs.user_id = u.id
            WHERE u.auth_id = auth.uid()
              AND (v.owner_id = u.id OR fs.id IS NOT NULL)
        )
    );

-- 4. Configure Supabase Storage bucket 'facility-photos' (5 MB limit, public read, JPEG/PNG/WebP)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'facility-photos',
    'facility-photos',
    true,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = true,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

-- Storage object policies scoped to 'facility-photos' and verified venue ownership by folder (<venue_id>/...)
DROP POLICY IF EXISTS "Public read access for facility photos" ON storage.objects;
CREATE POLICY "Public read access for facility photos"
    ON storage.objects
    FOR SELECT
    USING (bucket_id = 'facility-photos');

DROP POLICY IF EXISTS "Venue owners can upload facility photos" ON storage.objects;
CREATE POLICY "Venue owners can upload facility photos"
    ON storage.objects
    FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'facility-photos'
        AND EXISTS (
            SELECT 1
            FROM public.users u
            JOIN public.venues v ON v.id::text = (storage.foldername(name))[1]
            LEFT JOIN public.facility_staff fs ON fs.facility_id = v.id AND fs.user_id = u.id
            WHERE u.auth_id = auth.uid()
              AND (v.owner_id = u.id OR fs.id IS NOT NULL)
        )
    );

DROP POLICY IF EXISTS "Venue owners can update facility photos" ON storage.objects;
CREATE POLICY "Venue owners can update facility photos"
    ON storage.objects
    FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'facility-photos'
        AND EXISTS (
            SELECT 1
            FROM public.users u
            JOIN public.venues v ON v.id::text = (storage.foldername(name))[1]
            LEFT JOIN public.facility_staff fs ON fs.facility_id = v.id AND fs.user_id = u.id
            WHERE u.auth_id = auth.uid()
              AND (v.owner_id = u.id OR fs.id IS NOT NULL)
        )
    );

DROP POLICY IF EXISTS "Venue owners can delete facility photos" ON storage.objects;
CREATE POLICY "Venue owners can delete facility photos"
    ON storage.objects
    FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'facility-photos'
        AND EXISTS (
            SELECT 1
            FROM public.users u
            JOIN public.venues v ON v.id::text = (storage.foldername(name))[1]
            LEFT JOIN public.facility_staff fs ON fs.facility_id = v.id AND fs.user_id = u.id
            WHERE u.auth_id = auth.uid()
              AND (v.owner_id = u.id OR fs.id IS NOT NULL)
        )
    );

-- 5. Enable Realtime for venue_photos
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'venue_photos'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.venue_photos;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
