BEGIN;
ALTER TABLE public.marketplace_listings ADD COLUMN IF NOT EXISTS publish_request_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_listings_seller_publish_request_uidx
  ON public.marketplace_listings (seller_telegram_id, publish_request_id);
NOTIFY pgrst, 'reload schema';
COMMIT;
