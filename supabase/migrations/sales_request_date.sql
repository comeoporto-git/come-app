-- "Data do Pedido": the day we received the request for a service.
--
-- Filled from the emails linked to the sale: a Gmail thread id is the id of
-- its first message, and a Gmail id's high bits are that message's time in
-- milliseconds (id >> 20). So the request date is the day (Lisbon time) of the
-- earliest email linked to the sale, without asking Gmail for anything.
--
-- The trigger keeps it filled whenever emails are linked to a sale (Caixa de
-- Entrada creating or linking a sale, Gmail add-on), and moves it earlier when
-- an older email is linked. It can still be edited by hand on the service page.

ALTER TABLE sales ADD COLUMN IF NOT EXISTS request_date date;
COMMENT ON COLUMN sales.request_date IS 'Data do Pedido: day the service request was received (earliest linked email).';

-- Day of the first message of a Gmail thread, from its id: the add-on's
-- "thread-f:<decimal>" or the API's 16-digit hex. NULL for ids that carry no
-- time ("thread-a:r…", threads we started from a draft).
CREATE OR REPLACE FUNCTION gmail_thread_date(thread_id text)
RETURNS date
LANGUAGE plpgsql IMMUTABLE
SET search_path = public
AS $$
DECLARE
  t text := btrim(coalesce(thread_id, ''));
  n numeric := 0;
  i int;
BEGIN
  IF t ~ '^thread-f:[0-9]+$' THEN
    n := substr(t, 10)::numeric;
  ELSIF t ~* '^[0-9a-f]{16}$' THEN
    FOR i IN 1..16 LOOP
      n := n * 16 + position(lower(substr(t, i, 1)) IN '0123456789abcdef') - 1;
    END LOOP;
  ELSE
    RETURN NULL;
  END IF;
  RETURN (to_timestamp(floor(n / 1048576) / 1000) AT TIME ZONE 'Europe/Lisbon')::date;
END;
$$;

-- Earliest request date among a comma-separated list of thread ids.
CREATE OR REPLACE FUNCTION gmail_threads_first_date(thread_ids text)
RETURNS date
LANGUAGE sql IMMUTABLE
SET search_path = public
AS $$
  SELECT min(gmail_thread_date(x)) FROM unnest(string_to_array(coalesce(thread_ids, ''), ',')) AS x;
$$;

CREATE OR REPLACE FUNCTION sales_set_request_date()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  d date := gmail_threads_first_date(NEW.thread_ids);
BEGIN
  IF d IS NOT NULL AND (NEW.request_date IS NULL OR d < NEW.request_date) THEN
    NEW.request_date := d;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_sales_set_request_date ON sales;
CREATE TRIGGER trigger_sales_set_request_date
  BEFORE INSERT OR UPDATE OF thread_ids ON sales
  FOR EACH ROW EXECUTE FUNCTION sales_set_request_date();

-- Backfill, from every email linked to each sale: sales.thread_ids, the
-- Caixa de Entrada threads (inbox_threads.sale_id) and the older
-- sales.email_link (its Gmail web token decodes to the same thread id; done
-- once, outside SQL, giving the dates below). Not written to the activity
-- log: it is a one-off fill, not a change anyone made to the services.
ALTER TABLE sales DISABLE TRIGGER log_activity;
UPDATE sales s SET request_date = v.d
FROM (VALUES
  ('a88b8f6f-587f-44f5-9a65-67933f656e0c'::uuid, date '2026-06-24'),
  ('32817fed-f54b-817e-9b21-c3df26594d0f'::uuid, date '2026-03-18'),
  ('29317fed-f54b-8008-a907-f0bd45ac70ce'::uuid, date '2025-06-26'),
  ('32617fed-f54b-808b-b971-e3a5ceb17dab'::uuid, date '2026-02-10'),
  ('33b17fed-f54b-8187-b772-f50d89665b8b'::uuid, date '2026-04-07'),
  ('30217fed-f54b-8047-9e5c-dc0cee2814c1'::uuid, date '2026-01-23'),
  ('4a8db49d-9c77-49e9-95bb-1cd636796475'::uuid, date '2026-09-23'),
  ('2e717fed-f54b-8009-911d-f7c7693cf336'::uuid, date '2026-01-05'),
  ('32017fed-f54b-8008-8770-e3d6ecf93381'::uuid, date '2026-03-11'),
  ('e8e0a9ca-a4ab-4f43-9c12-05df57faf598'::uuid, date '2026-06-25'),
  ('2296d203-6e87-4cdd-b631-7fb9689a09d8'::uuid, date '2026-11-13'),
  ('920ded79-4478-4960-ab72-3cd89c762e9c'::uuid, date '2026-06-11'),
  ('2b517fed-f54b-80a8-8d58-c3958e02c422'::uuid, date '2025-11-24'),
  ('2a417fed-f54b-80ee-b5d1-d0d86c47a265'::uuid, date '2025-11-06'),
  ('afce8e7c-7734-4120-8faa-bf1a6138ec59'::uuid, date '2026-06-10'),
  ('30217fed-f54b-80a1-beec-c57dd7dc8d03'::uuid, date '2026-01-29'),
  ('36417fed-f54b-80c7-9104-e4cec00d8df3'::uuid, date '2026-05-06'),
  ('2d4842e2-f239-4ecb-802f-fc474addd54c'::uuid, date '2026-06-05'),
  ('36e17fed-f54b-8169-95d3-e746191b5e97'::uuid, date '2026-05-28'),
  ('c9569be5-5e07-4ffd-9d24-03f8ab9edc88'::uuid, date '2026-07-01'),
  ('5f1fe191-a053-4357-8a94-0c2f343a8239'::uuid, date '2026-06-25'),
  ('619cf1bc-92a5-431d-8a71-d8682869a8aa'::uuid, date '2026-07-12'),
  ('29517fed-f54b-80bf-8d5c-c304c387ccaf'::uuid, date '2025-10-23'),
  ('e9a8b189-2b85-4fee-bceb-eaf284537f0a'::uuid, date '2026-11-24'),
  ('c1273e81-62d3-42fe-a96f-8db921a2b938'::uuid, date '2026-09-09'),
  ('f069b011-e309-4752-bc11-a9340d0e58a4'::uuid, date '2026-10-09'),
  ('1d64b7da-abbb-45af-9dc0-988cda1d143d'::uuid, date '2026-06-16'),
  ('36223196-733c-4724-af7b-3aca51cad62d'::uuid, date '2026-06-30'),
  ('8d7a5684-1489-4227-932a-ced38f72a3df'::uuid, date '2026-09-29'),
  ('67b45495-f655-4814-8582-55b3fc801279'::uuid, date '2026-08-20'),
  ('3af45492-d433-40f8-8d7c-1547ea890b76'::uuid, date '2026-06-26'),
  ('c8c4bf71-2f61-425b-83a7-edd7945c9971'::uuid, date '2026-11-18'),
  ('33b17fed-f54b-819a-9e47-da9608e4187a'::uuid, date '2026-04-07'),
  ('6b822554-cf3f-4981-becb-9923bd15e7d1'::uuid, date '2026-06-16'),
  ('9168f835-2063-43a3-9fbe-f34b23f028d9'::uuid, date '2026-09-07'),
  ('29417fed-f54b-80be-87e3-dc0439ccc133'::uuid, date '2025-10-22'),
  ('b20f508d-6a5b-4a64-a4aa-187684143613'::uuid, date '2026-06-05'),
  ('c15a8cc0-e785-4cbf-94d2-bd6d94464021'::uuid, date '2026-09-17'),
  ('32217fed-f54b-802f-a8d5-ccd608538d8e'::uuid, date '2026-03-13'),
  ('31a17fed-f54b-80d5-a7e2-c1298d4a0f63'::uuid, date '2026-03-04'),
  ('945317aa-3c01-4a6e-9150-c8d90ea426b1'::uuid, date '2026-10-14'),
  ('36d17fed-f54b-8021-905b-c5fe62d3c4b3'::uuid, date '2026-05-26'),
  ('5e3df161-25a7-4180-8de9-d4c5bb0e8078'::uuid, date '2026-07-14'),
  ('9c29823f-53dc-41f4-8445-62bafba5efb3'::uuid, date '2026-11-25'),
  ('cd5f815d-d5f1-4e29-8a25-2b089d46a6ea'::uuid, date '2026-06-19'),
  ('6535b82f-b67b-437b-89b8-2b82f80edfe0'::uuid, date '2026-10-07'),
  ('35817fed-f54b-808c-ac19-c6a3303afe31'::uuid, date '2026-05-01'),
  ('0a21d1e8-dcd9-4176-a835-c52d65957ed6'::uuid, date '2026-08-28'),
  ('2cc17fed-f54b-8099-a9c9-d6ef219922a7'::uuid, date '2025-12-16'),
  ('01402a27-0ee3-4080-9814-7bec815a087e'::uuid, date '2026-11-19'),
  ('5ec5b522-8189-4ff4-aacb-11f18b04813a'::uuid, date '2026-07-15'),
  ('e99194bf-ccf3-467d-bbe5-fb7d920f7fd4'::uuid, date '2026-11-24'),
  ('3510020c-c3d5-47cd-9698-5748816d1975'::uuid, date '2026-06-26'),
  ('c7fe5ddb-6a21-4811-8dee-45289a1c762a'::uuid, date '2026-09-06'),
  ('f51d4873-c449-4541-997b-971a22873db3'::uuid, date '2026-11-24'),
  ('a649f739-61a3-4a22-b94a-ebf67cec6fe7'::uuid, date '2026-09-09'),
  ('34217fed-f54b-811b-ab68-d5864d0e1843'::uuid, date '2026-04-09'),
  ('2b217fed-f54b-8068-9e75-ca18648b159e'::uuid, date '2025-11-21'),
  ('2aa17fed-f54b-8047-b27e-fe6effd4fac0'::uuid, date '2025-11-13'),
  ('2b017fed-f54b-808a-b171-c0f8f6a77e0e'::uuid, date '2025-11-18'),
  ('30b17fed-f54b-800d-bc85-f871b175ba0b'::uuid, date '2026-02-16'),
  ('36417fed-f54b-815d-939e-e75baeca2e11'::uuid, date '2026-08-03'),
  ('96a5a7b1-bb4d-4279-acdc-dc0c35180262'::uuid, date '2026-07-02'),
  ('619a3a12-c63e-4b07-a853-344ccd319b40'::uuid, date '2026-06-30'),
  ('b9e083b5-3d34-473a-8c42-d691cbfa62c0'::uuid, date '2026-09-17'),
  ('2b117fed-f54b-8089-b4c0-d1d9e79cbea1'::uuid, date '2025-11-20'),
  ('224d1052-844b-48f5-8f8a-877d291cf03e'::uuid, date '2026-12-07'),
  ('34847507-038d-4873-802d-d97742d9a517'::uuid, date '2026-10-20'),
  ('721f818d-1501-47ef-9259-b2820955c652'::uuid, date '2026-08-28'),
  ('29317fed-f54b-8018-bf6d-d87fb4be76bf'::uuid, date '2025-08-10'),
  ('a7af4098-aa6a-4e87-a517-cda38c20ece3'::uuid, date '2026-08-27'),
  ('47affa6e-5911-4141-a757-96d0311edda7'::uuid, date '2026-07-15'),
  ('31917fed-f54b-80bc-a8e0-cb15d3ddc43e'::uuid, date '2026-03-04'),
  ('e34c90c1-8588-4c59-81dd-1d3098c1f7ec'::uuid, date '2026-12-10'),
  ('e3790684-b504-4b6e-b856-bcd8a436c00f'::uuid, date '2026-10-09'),
  ('f88ae3b7-15c6-4b11-975e-b0ae8161e9e1'::uuid, date '2026-11-17'),
  ('d7484ddc-2224-4864-8420-4731767e1a0f'::uuid, date '2026-10-28'),
  ('2f117fed-f54b-8059-a786-fad5afe0c258'::uuid, date '2026-01-23'),
  ('30417fed-f54b-8047-9d91-fc9e76ff8957'::uuid, date '2026-02-10'),
  ('656c871c-ee29-4b27-97d1-b69666d9b2f7'::uuid, date '2026-07-17'),
  ('03e05332-c802-43a2-b0ce-3164c249ce97'::uuid, date '2026-09-11'),
  ('225427c3-448e-4ca2-9643-845885032ba2'::uuid, date '2026-12-10'),
  ('4e571461-9ff6-4860-8235-d0a3027647e8'::uuid, date '2026-09-12'),
  ('412c4de5-c1a2-4bef-990e-a80ac1f12bbc'::uuid, date '2026-08-11'),
  ('32617fed-f54b-8199-939c-dedd8661e7de'::uuid, date '2026-03-17'),
  ('fe274e9a-b999-465a-967b-2cbaba7f6f87'::uuid, date '2026-09-21'),
  ('4e751b5b-0ac5-4798-971a-58ccf6559b0c'::uuid, date '2026-11-02'),
  ('36c17fed-f54b-802c-a8e6-d5c81e1462a8'::uuid, date '2026-05-18'),
  ('34f17fed-f54b-81ab-9302-efe361e57f0a'::uuid, date '2026-04-27'),
  ('36e17fed-f54b-8105-ac4f-ec95d36f85fd'::uuid, date '2026-05-28'),
  ('36e17fed-f54b-8050-a13a-ed341252c806'::uuid, date '2026-05-28'),
  ('34a17fed-f54b-8010-8973-eaf80b84e472'::uuid, date '2026-04-21'),
  ('161f6591-d95e-44d3-b2a0-bd71cc170ade'::uuid, date '2026-09-14'),
  ('09d72528-e380-452d-b839-8ab17b16e2b4'::uuid, date '2026-11-17'),
  ('a438c6a2-975a-4987-951e-4a5f4413b282'::uuid, date '2026-09-01'),
  ('34f17fed-f54b-807c-a09d-d61be6b407ea'::uuid, date '2026-04-27'),
  ('35017fed-f54b-814f-a74b-f58ff1547a58'::uuid, date '2026-04-16'),
  ('34a17fed-f54b-804b-8bc6-cc520733ad86'::uuid, date '2026-06-16'),
  ('35817fed-f54b-81f2-b564-dad2497e4c9f'::uuid, date '2026-05-05'),
  ('32017fed-f54b-80b2-a329-f567170ecca0'::uuid, date '2026-03-11'),
  ('923d66e7-6517-466e-abf6-3d742599d0fc'::uuid, date '2026-09-22'),
  ('d10428e5-9985-45d3-9964-fccca4c13f26'::uuid, date '2026-07-18'),
  ('39da87fe-bb7f-4a79-9d16-7c9693d546f9'::uuid, date '2026-10-13'),
  ('0b4706c3-d9df-4533-b79f-56eb578b50a2'::uuid, date '2026-07-20'),
  ('34417fed-f54b-8163-970f-c5d7d219dcc7'::uuid, date '2026-04-16'),
  ('32c17fed-f54b-8126-b63c-f5bdada1f631'::uuid, date '2026-03-18'),
  ('32717fed-f54b-80ae-b155-ff24ae0eaebe'::uuid, date '2026-02-18'),
  ('34417fed-f54b-8004-80f6-f8f96a976c91'::uuid, date '2026-04-14'),
  ('32617fed-f54b-80f4-8f6e-e929b31f4dba'::uuid, date '2026-03-17'),
  ('30217fed-f54b-800d-9b63-eba1555f2947'::uuid, date '2026-01-29'),
  ('33617fed-f54b-80b5-a4f7-e6973bb71163'::uuid, date '2026-07-07'),
  ('32217fed-f54b-8087-8849-e92fe9c9f41f'::uuid, date '2026-03-13'),
  ('32f17fed-f54b-80d8-986f-ce3b8cc5a158'::uuid, date '2026-03-25'),
  ('32c17fed-f54b-815d-b638-f5de887acd82'::uuid, date '2026-03-20'),
  ('32517fed-f54b-80ce-b043-ee5095d5f046'::uuid, date '2026-03-11'),
  ('e74f48be-1cbb-4fa6-b520-f34853e076cf'::uuid, date '2026-12-01'),
  ('6b83f18f-b174-4eb4-910c-f6bffd6c4626'::uuid, date '2026-08-31'),
  ('33b17fed-f54b-81f7-9ad4-f07eb2174f99'::uuid, date '2026-04-01'),
  ('30b17fed-f54b-80ad-b1ea-e103be5e7692'::uuid, date '2026-02-15'),
  ('30b17fed-f54b-80fe-b10a-c513cc41d2f1'::uuid, date '2026-02-18'),
  ('31f17fed-f54b-808a-a049-d84efa1eccaf'::uuid, date '2026-03-10'),
  ('31b17fed-f54b-8063-a957-e9e8b2ea6dc8'::uuid, date '2026-03-06'),
  ('0d8150e7-0da9-459c-9a54-dbee61e7ed88'::uuid, date '2026-07-17'),
  ('32017fed-f54b-8092-839a-fd54b35753b6'::uuid, date '2026-03-12'),
  ('31417fed-f54b-80db-b2f7-efb4d78ed6ac'::uuid, date '2026-02-27'),
  ('31e17fed-f54b-8099-9c1b-fcb1e4321359'::uuid, date '2026-03-09'),
  ('31a17fed-f54b-8062-b6ca-f396e32941ef'::uuid, date '2026-03-05'),
  ('31017fed-f54b-802a-9251-e7871f5c8e04'::uuid, date '2026-02-23'),
  ('32017fed-f54b-809f-8ac3-ccbb42a602ec'::uuid, date '2026-03-12'),
  ('30b17fed-f54b-800c-acb7-fb17297b31ef'::uuid, date '2026-02-18'),
  ('b88c1cff-2ee0-4eb0-b404-bb387136ff8c'::uuid, date '2026-11-10'),
  ('32017fed-f54b-8066-9d05-f098fa88680f'::uuid, date '2026-03-11'),
  ('31a17fed-f54b-804a-b4ea-eff5e31f8324'::uuid, date '2026-03-05'),
  ('31e17fed-f54b-80c3-bf25-f6bf49ae87ca'::uuid, date '2026-03-09'),
  ('5676c5f3-bed0-46f3-8825-4c9322596ed6'::uuid, date '2026-11-16'),
  ('2f117fed-f54b-80f4-aef8-f56c363277ae'::uuid, date '2026-01-23'),
  ('30417fed-f54b-80dc-8d38-c848aaff189b'::uuid, date '2026-02-03'),
  ('30217fed-f54b-80ae-a4ba-c8d8ee572c7e'::uuid, date '2026-02-07'),
  ('2fd17fed-f54b-809a-ae22-ed900330dcea'::uuid, date '2026-02-04'),
  ('30217fed-f54b-80fa-9a74-d060c4c875ed'::uuid, date '2026-01-29'),
  ('1cdf29f6-9beb-4702-b79b-c1568994758b'::uuid, date '2026-10-14'),
  ('30217fed-f54b-80e4-a8b7-f4db654504f2'::uuid, date '2026-02-18'),
  ('2f117fed-f54b-8062-9785-dc92cb457afa'::uuid, date '2026-01-22'),
  ('30217fed-f54b-80be-8d6c-c66305a9e850'::uuid, date '2026-02-04'),
  ('2f717fed-f54b-808c-81c0-e4fac8f3cb3b'::uuid, date '2026-01-28'),
  ('2ed17fed-f54b-8009-a9e2-f3e226254927'::uuid, date '2026-01-19'),
  ('2ed17fed-f54b-80af-b63d-c1e4b1d940f7'::uuid, date '2026-01-16'),
  ('2e217fed-f54b-80b3-8c94-e82de66053ab'::uuid, date '2025-12-31'),
  ('2a017fed-f54b-80ed-acb1-e7e137698629'::uuid, date '2025-10-28'),
  ('2c717fed-f54b-80a0-bfb8-e4e5cefe10fd'::uuid, date '2025-12-11'),
  ('2bd17fed-f54b-80c3-842d-f09c5c19b201'::uuid, date '2025-12-01'),
  ('2a017fed-f54b-8063-b8d0-c1d93d8c2775'::uuid, date '2025-10-21'),
  ('2cc17fed-f54b-8032-abc3-ff5a9cf1d6bf'::uuid, date '2025-12-12'),
  ('29417fed-f54b-8005-aff1-c782832c17c8'::uuid, date '2025-10-09'),
  ('29417fed-f54b-8064-8010-ecef3a0d02f5'::uuid, date '2025-10-17'),
  ('29317fed-f54b-80dd-9df9-d76b9b07da03'::uuid, date '2025-09-26'),
  ('30b17fed-f54b-803a-b3bf-e86c0fd5afb0'::uuid, date '2026-02-16'),
  ('2cc17fed-f54b-80c0-a563-ceb939e207e5'::uuid, date '2025-12-17'),
  ('4aefb3f8-6d32-49ec-a965-2efa935832ce'::uuid, date '2026-11-16'),
  ('09044e8a-6705-4860-8587-162b0f7abf49'::uuid, date '2026-06-23'),
  ('2e217fed-f54b-8029-8fba-fad9efbf7e9f'::uuid, date '2026-01-05'),
  ('29317fed-f54b-8069-a871-f4bd6f16c57f'::uuid, date '2025-08-25'),
  ('29317fed-f54b-80af-8b54-d09d1ce79fa0'::uuid, date '2025-07-21'),
  ('2a317fed-f54b-8062-8fdf-e60afd61ede7'::uuid, date '2025-11-06'),
  ('34a17fed-f54b-800d-a8a4-fb2e4659d1ac'::uuid, date '2026-06-16'),
  ('2cc17fed-f54b-80b7-843b-e5a0c406d5e0'::uuid, date '2025-12-16'),
  ('29317fed-f54b-80b3-9e20-c1fa0ed99f4b'::uuid, date '2025-09-09'),
  ('29317fed-f54b-804c-8fb9-df29dddcea5f'::uuid, date '2025-10-02'),
  ('29317fed-f54b-80b5-9b36-ca8f8e789914'::uuid, date '2025-09-16'),
  ('29317fed-f54b-80e4-87bf-f325fb4c6485'::uuid, date '2025-08-27'),
  ('29317fed-f54b-800e-ad5a-f49162d77eb5'::uuid, date '2025-07-01'),
  ('29317fed-f54b-80ab-9059-fde92f8abb25'::uuid, date '2025-07-21'),
  ('29317fed-f54b-80a4-a8c6-fe99033c19d6'::uuid, date '2025-08-29'),
  ('29317fed-f54b-8094-8c19-eaa13ef99a4e'::uuid, date '2025-07-11'),
  ('29317fed-f54b-80f2-8901-e76f10293c5a'::uuid, date '2025-08-06'),
  ('29317fed-f54b-8036-a399-cf53edfe0716'::uuid, date '2025-09-15'),
  ('29317fed-f54b-80b6-ace1-f9b62936f366'::uuid, date '2025-07-14'),
  ('29317fed-f54b-8040-936f-d3038f2fe961'::uuid, date '2025-08-01'),
  ('29317fed-f54b-80ac-a2a1-c410b3d4a4ca'::uuid, date '2025-09-03'),
  ('29317fed-f54b-8093-acc1-ed0bf5797bfe'::uuid, date '2025-07-01'),
  ('29317fed-f54b-80b4-9b33-e91b71fb267e'::uuid, date '2025-06-09'),
  ('29317fed-f54b-80ab-bb3a-e42317f2573f'::uuid, date '2025-07-21'),
  ('29317fed-f54b-80ef-930f-e8ec7ebbbdb2'::uuid, date '2025-09-02'),
  ('29317fed-f54b-80f3-9e2a-e08358f1cf55'::uuid, date '2025-07-03'),
  ('28f17fed-f54b-8042-ae07-d57315d61af9'::uuid, date '2025-06-23'),
  ('28f17fed-f54b-80e5-b338-ec4445684d2f'::uuid, date '2025-07-02'),
  ('28f17fed-f54b-80b0-b0bb-f52669ae2cc7'::uuid, date '2025-06-03'),
  ('28f17fed-f54b-8054-a0f6-e3a813d76373'::uuid, date '2025-04-02'),
  ('28f17fed-f54b-8029-9ce0-f89ae8108721'::uuid, date '2025-08-19'),
  ('28f17fed-f54b-807c-b6cd-c7380d47d7aa'::uuid, date '2024-11-18'),
  ('28f17fed-f54b-8073-baef-faf8dc92b532'::uuid, date '2025-06-13'),
  ('28f17fed-f54b-804f-9b70-e2af530db24c'::uuid, date '2025-05-27'),
  ('28f17fed-f54b-8007-b0b0-e2074153916b'::uuid, date '2025-08-29'),
  ('28e17fed-f54b-80c8-acfa-d4798d97722b'::uuid, date '2025-07-14'),
  ('28e17fed-f54b-80a9-aa65-ff0b79232662'::uuid, date '2025-07-04'),
  ('28e17fed-f54b-8082-a64d-fb451856ac87'::uuid, date '2025-07-28'),
  ('28e17fed-f54b-8056-bdf2-ebaf02011965'::uuid, date '2025-08-04'),
  ('28e17fed-f54b-8088-bb66-f5c7b14318fd'::uuid, date '2025-08-04'),
  ('28e17fed-f54b-80b8-999c-f2acc142760b'::uuid, date '2025-07-25'),
  ('28e17fed-f54b-80c5-9c86-e72e47904b8a'::uuid, date '2025-06-04'),
  ('28e17fed-f54b-80cb-83b7-ce9bbe0cc00f'::uuid, date '2025-05-28'),
  ('28e17fed-f54b-80a8-9b97-d58e91052a1c'::uuid, date '2025-04-03'),
  ('28e17fed-f54b-80b7-bd09-efbce769793b'::uuid, date '2025-05-16'),
  ('28e17fed-f54b-808e-9c54-ec4849f70055'::uuid, date '2025-05-07'),
  ('28e17fed-f54b-8094-a08d-dd512b811d3a'::uuid, date '2025-05-07'),
  ('28e17fed-f54b-80f2-a520-e399e704f767'::uuid, date '2025-03-27'),
  ('28e17fed-f54b-8012-9145-fa77286141a9'::uuid, date '2025-04-01'),
  ('28e17fed-f54b-8052-845e-cfcd54f45235'::uuid, date '2025-02-19'),
  ('28e17fed-f54b-80b0-aaff-f8cea2929b74'::uuid, date '2025-02-18'),
  ('28e17fed-f54b-8030-8f29-e1ec5277e899'::uuid, date '2025-01-29')
) AS v(id, d)
WHERE s.id = v.id AND s.request_date IS NULL;
ALTER TABLE sales ENABLE TRIGGER log_activity;
