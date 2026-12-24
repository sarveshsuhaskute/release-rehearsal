-- One website of the admin user, with one visitor from California an hour ago.
-- The admin user itself comes from Umami's first migration.
INSERT INTO website (website_id, name, domain, user_id, created_by) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Bakery', 'bakery.example', '41e2b680-648e-4b09-bcd7-3e2b10c06264', '41e2b680-648e-4b09-bcd7-3e2b10c06264');

INSERT INTO session (session_id, website_id, hostname, browser, os, device, screen, language, country, subdivision1, subdivision2, city, created_at) VALUES
  ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'bakery.example', 'firefox', 'Mac OS', 'desktop', '1440x900', 'en-US', 'US', 'US-CA', NULL, 'Fresno', now() - interval '1 hour');

INSERT INTO website_event (event_id, website_id, session_id, visit_id, url_path, page_title, event_type, event_name, created_at) VALUES
  ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '44444444-4444-4444-8444-444444444444', '/bread', 'Bread', 1, NULL, now() - interval '1 hour');
