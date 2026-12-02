BEGIN;

CREATE TABLE accounts (
    id text PRIMARY KEY,
    email text NOT NULL UNIQUE,
    password_salt text NOT NULL,
    password_hash bytea NOT NULL,
    is_admin boolean NOT NULL DEFAULT false
);

CREATE TABLE organizations (
    id text PRIMARY KEY
);

CREATE TABLE memberships (
    account_id text PRIMARY KEY REFERENCES accounts(id),
    organization_id text NOT NULL REFERENCES organizations(id)
);

CREATE TABLE communes (
    id text PRIMARY KEY,
    name text NOT NULL,
    governorate text NOT NULL,
    centroid_lat double precision CHECK (centroid_lat BETWEEN -90 AND 90),
    centroid_lon double precision CHECK (centroid_lon BETWEEN -180 AND 180),
    CHECK ((centroid_lat IS NULL) = (centroid_lon IS NULL))
);

CREATE TABLE listings (
    id text PRIMARY KEY,
    owner_id text NOT NULL,
    organization_id text REFERENCES organizations(id),
    commune_id text REFERENCES communes(id),
    category text NOT NULL CHECK (category IN ('land', 'agricultural_land', 'guesthouse')),
    status text NOT NULL CHECK (status IN ('draft', 'pending', 'published', 'refused', 'withdrawn')),
    title text NOT NULL,
    description text NOT NULL,
    price_millimes bigint CHECK (price_millimes > 0),
    attributes jsonb NOT NULL CHECK (jsonb_typeof(attributes) = 'object'),
    phone_e164 text CHECK (phone_e164 ~ '^\+216[0-9]{8}$'),
    phone_version integer NOT NULL CHECK (phone_version >= 0),
    row_version integer NOT NULL CHECK (row_version > 0),
    submitted_at timestamptz,
    published_at timestamptz,
    updated_at timestamptz NOT NULL,
    last_refusal_reason text,
    return_reason text,
    CHECK ((status = 'published') = (published_at IS NOT NULL)),
    CHECK (status NOT IN ('pending', 'published') OR
        (submitted_at IS NOT NULL AND commune_id IS NOT NULL AND price_millimes IS NOT NULL
         AND phone_e164 IS NOT NULL AND title <> '' AND description <> ''))
);

CREATE INDEX listings_public_recent ON listings (published_at DESC, id DESC) WHERE status = 'published';
CREATE INDEX listings_public_category_commune ON listings (category, commune_id, published_at DESC, id DESC)
    WHERE status = 'published';
CREATE INDEX listings_public_commune ON listings (commune_id, published_at DESC, id DESC) WHERE status = 'published';
CREATE INDEX listings_public_price ON listings (price_millimes, id) WHERE status = 'published';
CREATE INDEX listings_owner ON listings (owner_id, updated_at DESC, id DESC) WHERE organization_id IS NULL;
CREATE INDEX listings_organization ON listings (organization_id, updated_at DESC, id DESC) WHERE organization_id IS NOT NULL;
CREATE INDEX listings_pending ON listings (submitted_at, id) WHERE status = 'pending';

CREATE TABLE listing_photos (
    listing_id text PRIMARY KEY REFERENCES listings(id) ON DELETE CASCADE,
    mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png')),
    bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 2097152)
);

CREATE TABLE moderation_transitions (
    sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    listing_id text NOT NULL REFERENCES listings(id),
    actor_id text NOT NULL,
    old_status text NOT NULL,
    new_status text NOT NULL,
    reason text,
    occurred_at timestamptz NOT NULL
);
CREATE INDEX moderation_listing_history ON moderation_transitions (listing_id, sequence DESC);

CREATE TABLE deposit_events (
    listing_id text NOT NULL REFERENCES listings(id),
    kind text NOT NULL CHECK (kind IN ('draft', 'submitted', 'sms_requested', 'sms_verified')),
    occurred_at timestamptz NOT NULL,
    PRIMARY KEY (listing_id, kind)
);
CREATE INDEX deposit_event_cohort ON deposit_events (kind, occurred_at);

CREATE TABLE measured_searches (
    id text PRIMARY KEY,
    occurred_at timestamptz NOT NULL,
    empty boolean NOT NULL,
    opened boolean NOT NULL,
    platform text NOT NULL CHECK (platform IN ('web', 'android', 'ios', 'unknown')),
    category text NOT NULL CHECK (category IN ('land', 'agricultural_land', 'guesthouse', 'unfiltered', 'unknown'))
);
CREATE INDEX measured_search_period ON measured_searches (occurred_at);

CREATE TABLE web_listing_views (
    event_id text PRIMARY KEY,
    occurred_at timestamptz NOT NULL
);
CREATE INDEX web_listing_view_period ON web_listing_views (occurred_at);

COMMIT;
