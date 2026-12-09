-- Remove legacy mock column defaults (4.8 / 42) from public.venues
-- and sync rating / review_count strictly from actual rows in public.reviews.

ALTER TABLE public.venues
  ALTER COLUMN rating DROP NOT NULL,
  ALTER COLUMN rating SET DEFAULT NULL,
  ALTER COLUMN review_count SET DEFAULT 0;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'reviews'
  ) THEN
    -- Recompute venues that have actual user-submitted reviews
    UPDATE public.venues v
    SET
      rating = sub.avg_rating,
      review_count = sub.total_reviews
    FROM (
      SELECT
        venue_id,
        ROUND(AVG(rating)::numeric, 1) AS avg_rating,
        COUNT(*)::int AS total_reviews
      FROM public.reviews
      GROUP BY venue_id
    ) sub
    WHERE v.id = sub.venue_id;

    -- Clear ratings on all venues with zero user-submitted reviews
    UPDATE public.venues v
    SET
      rating = NULL,
      review_count = 0
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.reviews r
      WHERE r.venue_id = v.id
    )
    AND (v.rating IS NOT NULL OR COALESCE(v.review_count, 0) <> 0);
  ELSE
    -- public.reviews does not exist yet -> zero user-submitted reviews exist
    UPDATE public.venues
    SET
      rating = NULL,
      review_count = 0
    WHERE rating IS NOT NULL OR COALESCE(review_count, 0) <> 0;
  END IF;
END $$;
