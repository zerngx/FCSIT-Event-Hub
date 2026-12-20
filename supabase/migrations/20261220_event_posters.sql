-- Optional poster image for an event, shown as the card cover on hover in the events feed.
-- Holds a path under the web app's public folder (e.g. /posters/x.jpg) or a full image URL.
alter table public.events add column poster_url text;
