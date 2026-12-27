-- Canonical storage representation for SQLC, not a deployment bootstrap.
-- Runtime security/functions/grants live in migrations and role provisioning.
-- See schema-verification.md for disposable-database parity verification.

-- Users table
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR(256) UNIQUE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE workout_timer (
    user_id varchar(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    device_id uuid NOT NULL,
    revision bigint NOT NULL CHECK (revision > 0),
    due_at timestamptz,
    delivery jsonb,
    PRIMARY KEY (user_id, device_id),
    CHECK ((due_at IS NULL) = (delivery IS NULL))
);
CREATE INDEX workout_timer_pending ON workout_timer(due_at) WHERE due_at IS NOT NULL;

-- User feature access table
CREATE TABLE user_feature_access (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    feature_key VARCHAR(128) NOT NULL,
    source VARCHAR(64) NOT NULL,
    source_reference VARCHAR(256),
    granted_by VARCHAR(256),
    note VARCHAR(512),
    starts_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT user_feature_access_feature_key_not_empty CHECK (btrim(feature_key) <> ''),
    CONSTRAINT user_feature_access_source_not_empty CHECK (btrim(source) <> ''),
    CONSTRAINT user_feature_access_expiry_after_start CHECK (
        expires_at IS NULL OR expires_at > starts_at
    ),
    CONSTRAINT user_feature_access_revoked_after_start CHECK (
        revoked_at IS NULL OR revoked_at >= starts_at
    )
);

CREATE TABLE stripe_customers (
    user_id VARCHAR(256) PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    stripe_customer_id VARCHAR(256) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT stripe_customers_customer_id_not_empty CHECK (btrim(stripe_customer_id) <> '')
);

CREATE TABLE stripe_subscriptions (
    stripe_subscription_id VARCHAR(256) PRIMARY KEY,
    user_id VARCHAR(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    stripe_customer_id VARCHAR(256) NOT NULL,
    stripe_price_id VARCHAR(256),
    stripe_event_created_at TIMESTAMPTZ NOT NULL,
    status VARCHAR(64) NOT NULL,
    cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
    cancel_at TIMESTAMPTZ,
    current_period_start TIMESTAMPTZ,
    current_period_end TIMESTAMPTZ,
    trial_start TIMESTAMPTZ,
    trial_end TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT stripe_subscriptions_customer_id_not_empty CHECK (btrim(stripe_customer_id) <> ''),
    CONSTRAINT stripe_subscriptions_status_not_empty CHECK (btrim(status) <> '')
);

CREATE TABLE stripe_webhook_events (
    stripe_event_id VARCHAR(256) PRIMARY KEY,
    event_type VARCHAR(128) NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT stripe_webhook_events_event_type_not_empty CHECK (btrim(event_type) <> '')
);

CREATE TABLE ai_chat_trial_prompt_usage (
    user_id VARCHAR(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    stripe_subscription_id VARCHAR(256) NOT NULL REFERENCES stripe_subscriptions(stripe_subscription_id) ON DELETE CASCADE,
    prompt_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, stripe_subscription_id),
    CONSTRAINT ai_chat_trial_prompt_usage_count_non_negative CHECK (prompt_count >= 0)
);

-- AI chat conversations table
CREATE TABLE ai_chat_conversation (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    title VARCHAR(256),
    latest_workout_draft JSONB,
    latest_workout_draft_source_run_id INTEGER,
    latest_workout_draft_saved_workout_id INTEGER,
    latest_workout_draft_saved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_message_at TIMESTAMPTZ,
    CONSTRAINT ai_chat_conversation_title_not_empty CHECK (
        title IS NULL OR btrim(title) <> ''
    ),
    CONSTRAINT ai_chat_conversation_user_id_id_unique UNIQUE (user_id, id)
);

-- AI chat messages table
CREATE TABLE ai_chat_message (
    id SERIAL PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES ai_chat_conversation(id) ON DELETE CASCADE,
    user_id VARCHAR(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    role VARCHAR(32) NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    status VARCHAR(32) NOT NULL,
    error_message VARCHAR(512),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMPTZ,
    CONSTRAINT ai_chat_message_role_valid CHECK (
        role IN ('user', 'assistant')
    ),
    CONSTRAINT ai_chat_message_status_valid CHECK (
        status IN ('streaming', 'completed', 'failed', 'stopped')
    ),
    CONSTRAINT ai_chat_message_error_not_empty CHECK (
        error_message IS NULL OR btrim(error_message) <> ''
    ),
    CONSTRAINT ai_chat_message_user_conversation_id_unique UNIQUE (user_id, conversation_id, id)
);

-- AI chat runs table
CREATE TABLE ai_chat_run (
    id SERIAL PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES ai_chat_conversation(id) ON DELETE CASCADE,
    user_id VARCHAR(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    user_message_id INTEGER NOT NULL REFERENCES ai_chat_message(id) ON DELETE CASCADE,
    assistant_message_id INTEGER NOT NULL REFERENCES ai_chat_message(id) ON DELETE CASCADE,
    model VARCHAR(128) NOT NULL,
    status VARCHAR(32) NOT NULL,
    request_id VARCHAR(128),
    error_message VARCHAR(512),
    workout_draft JSONB,
    generation_status VARCHAR(32) NOT NULL DEFAULT 'queued',
    generation_owner VARCHAR(128),
    generation_lease_expires_at TIMESTAMPTZ,
    generation_heartbeat_at TIMESTAMPTZ,
    generation_attempt INTEGER NOT NULL DEFAULT 0,
    interrupted_at TIMESTAMPTZ,
    interruption_reason VARCHAR(128),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMPTZ,
    system_prompt TEXT NOT NULL DEFAULT '',
    trial_charge_subscription_id VARCHAR(256) REFERENCES stripe_subscriptions(stripe_subscription_id) ON DELETE SET NULL,
    request_timezone TEXT NOT NULL DEFAULT 'UTC',
    CONSTRAINT ai_chat_run_status_valid CHECK (
        status IN ('streaming', 'completed', 'failed', 'stopped')
    ),
    CONSTRAINT ai_chat_run_model_not_empty CHECK (btrim(model) <> ''),
    CONSTRAINT ai_chat_run_request_id_not_empty CHECK (
        request_id IS NULL OR btrim(request_id) <> ''
    ),
    CONSTRAINT ai_chat_run_error_not_empty CHECK (
        error_message IS NULL OR btrim(error_message) <> ''
    ),
    CONSTRAINT ai_chat_run_generation_status_valid CHECK (
        generation_status IN ('queued', 'generating', 'completed', 'failed', 'interrupted', 'stopped')
    ),
    CONSTRAINT ai_chat_run_generation_owner_not_empty CHECK (
        generation_owner IS NULL OR btrim(generation_owner) <> ''
    ),
    CONSTRAINT ai_chat_run_generation_attempt_non_negative CHECK (
        generation_attempt >= 0
    ),
    CONSTRAINT ai_chat_run_interruption_reason_not_empty CHECK (
        interruption_reason IS NULL OR btrim(interruption_reason) <> ''
    ),
    CONSTRAINT ai_chat_run_user_message_unique UNIQUE (user_message_id),
    CONSTRAINT ai_chat_run_assistant_message_unique UNIQUE (assistant_message_id)
);

CREATE TABLE ai_chat_stream_chunk (
    run_id INTEGER NOT NULL REFERENCES ai_chat_run(id) ON DELETE CASCADE,
    user_id VARCHAR(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    sequence INTEGER NOT NULL,
    delta_text TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (run_id, sequence),
    CONSTRAINT ai_chat_stream_chunk_sequence_positive CHECK (sequence > 0),
    CONSTRAINT ai_chat_stream_chunk_delta_not_empty CHECK (btrim(delta_text) <> '')
);

CREATE TABLE user_training_profile (
    user_id VARCHAR(256) PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    primary_goal VARCHAR(64),
    goals TEXT[] NOT NULL DEFAULT '{}',
    CONSTRAINT user_training_profile_goals_valid CHECK (goals <@ ARRAY['strength', 'hypertrophy', 'endurance', 'general_fitness', 'weight_loss', 'mobility']::text[] AND array_position(goals, NULL) IS NULL AND cardinality(goals) <= 6),
    experience_level VARCHAR(32),
    preferred_session_duration_minutes INTEGER,
    usual_training_location VARCHAR(64),
    available_equipment JSONB NOT NULL DEFAULT '[]'::jsonb,
    avoided_exercises JSONB NOT NULL DEFAULT '[]'::jsonb,
    movement_limitations JSONB,
    source_conversation_id INTEGER,
    source_message_id INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT user_training_profile_primary_goal_valid CHECK (
        primary_goal IS NULL OR primary_goal IN (
            'strength',
            'hypertrophy',
            'endurance',
            'general_fitness',
            'weight_loss',
            'mobility'
        )
    ),
    CONSTRAINT user_training_profile_experience_level_valid CHECK (
        experience_level IS NULL OR experience_level IN (
            'beginner',
            'intermediate',
            'advanced'
        )
    ),
    CONSTRAINT user_training_profile_duration_bounds CHECK (
        preferred_session_duration_minutes IS NULL
        OR preferred_session_duration_minutes BETWEEN 10 AND 240
    ),
    CONSTRAINT user_training_profile_location_valid CHECK (
        usual_training_location IS NULL OR usual_training_location IN (
            'gym',
            'home',
            'outdoor',
            'travel'
        )
    ),
    CONSTRAINT user_training_profile_available_equipment_array CHECK (
        jsonb_typeof(available_equipment) = 'array'
    ),
    CONSTRAINT user_training_profile_avoided_exercises_array CHECK (
        jsonb_typeof(avoided_exercises) = 'array'
    ),
    CONSTRAINT user_training_profile_movement_limitations_array CHECK (
        movement_limitations IS NULL OR jsonb_typeof(movement_limitations) = 'array'
    ),
    CONSTRAINT user_training_profile_source_message_requires_conversation CHECK (
        source_message_id IS NULL OR source_conversation_id IS NOT NULL
    ),
    CONSTRAINT user_training_profile_source_conversation_owner_fk FOREIGN KEY (
        user_id,
        source_conversation_id
    ) REFERENCES ai_chat_conversation (
        user_id,
        id
    ) ON DELETE SET NULL (source_conversation_id),
    CONSTRAINT user_training_profile_source_message_owner_conversation_fk FOREIGN KEY (
        user_id,
        source_conversation_id,
        source_message_id
    ) REFERENCES ai_chat_message (
        user_id,
        conversation_id,
        id
    ) ON DELETE SET NULL (source_message_id)
);

-- Workouts table
-- The one answer to "which day was this workout?": the chosen calendar date, or
-- the timestamp's date in the viewer's zone. Without a zone, use the session's.
CREATE FUNCTION workout_day(stamp timestamptz, calendar_day date, zone text)
RETURNS date LANGUAGE SQL STABLE AS $$
    -- A leading colon selects tzdata rules, bypassing PostgreSQL abbreviation lookup.
    SELECT CASE WHEN calendar_day IS NOT NULL THEN calendar_day
                WHEN zone IS NULL THEN stamp::date
                ELSE (stamp AT TIME ZONE (':' || zone))::date END
$$;

CREATE TABLE workout (
    id SERIAL PRIMARY KEY,
    date TIMESTAMPTZ NOT NULL,
    notes VARCHAR(256),
    workout_focus VARCHAR(256),
    duration_seconds INTEGER CHECK (duration_seconds BETWEEN 1 AND 604800),
    recommendation_context JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(recommendation_context) = 'array'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ,
    user_id VARCHAR(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    date_intent TEXT,
    calendar_date DATE,
    CONSTRAINT workout_date_intent_valid CHECK (
        (date_intent IS NULL AND calendar_date IS NULL)
        OR (date_intent IS NOT NULL AND date_intent = 'calendar' AND calendar_date IS NOT NULL)
        OR (date_intent IS NOT NULL AND date_intent = 'instant' AND calendar_date IS NULL)
    )
);

ALTER TABLE workout ADD COLUMN assistant_draft_id text, ADD COLUMN assistant_save_hash bytea;
CREATE UNIQUE INDEX workout_assistant_draft ON workout(user_id, assistant_draft_id) WHERE assistant_draft_id IS NOT NULL;

-- save_key identifies one device draft. version detects a newer saved edit, and
-- edit_hash recognizes a repeat of the latest one.
ALTER TABLE workout
    ADD COLUMN save_key uuid,
    ADD COLUMN save_hash bytea,
    ADD COLUMN version integer NOT NULL DEFAULT 1,
    ADD COLUMN edit_hash bytea;
CREATE UNIQUE INDEX workout_save_key ON workout(user_id, save_key) WHERE save_key IS NOT NULL;

-- Treat a changed timestamp without a separate intent write as legacy.
-- A new writer can replace intent in the same transaction, without assigning date.
CREATE FUNCTION clear_workout_date_intent_on_date_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.date_intent := NULL;
    NEW.calendar_date := NULL;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION clear_workout_date_intent_on_date_change() FROM PUBLIC;

CREATE TRIGGER workout_clear_date_intent_on_date_change
BEFORE UPDATE OF date ON workout
FOR EACH ROW
WHEN (OLD.date IS DISTINCT FROM NEW.date AND OLD.date_intent IS NOT NULL)
EXECUTE FUNCTION clear_workout_date_intent_on_date_change();

-- Exercises table  
CREATE TABLE exercise (
    -- BEGIN GENERATED CATALOG MEMBERSHIP
    catalog_id TEXT CHECK (catalog_id IN (
    'Ab_Roller',
    'Barbell_Bench_Press_-_Medium_Grip',
    'Barbell_Curl',
    'Barbell_Deadlift',
    'Barbell_Full_Squat',
    'Bent_Over_Barbell_Row',
    'Butterfly',
    'Cable_Hammer_Curls_-_Rope_Attachment',
    'Cable_Internal_Rotation',
    'Cable_Rear_Delt_Fly',
    'Calf_Press',
    'Crunches',
    'Dumbbell_Bench_Press',
    'Dumbbell_Flyes',
    'Dumbbell_Lunges',
    'Dumbbell_Shoulder_Press',
    'Hack_Squat',
    'Hammer_Curls',
    'Incline_Dumbbell_Curl',
    'Incline_Dumbbell_Press',
    'Incline_Hammer_Curls',
    'JM_Press',
    'Leg_Extensions',
    'Leg_Press',
    'Leverage_Iso_Row',
    'Lying_Leg_Curls',
    'Machine_Bench_Press',
    'Machine_Preacher_Curls',
    'Machine_Shoulder_Military_Press',
    'One-Arm_Dumbbell_Row',
    'Plank',
    'Preacher_Hammer_Dumbbell_Curl',
    'Pullups',
    'Pushups',
    'Reverse_Machine_Flyes',
    'Romanian_Deadlift',
    'Seated_Cable_Rows',
    'Seated_Calf_Raise',
    'Seated_Dumbbell_Curl',
    'Seated_Dumbbell_Press',
    'Seated_Leg_Curl',
    'Side_Lateral_Raise',
    'Split_Squat_with_Dumbbells',
    'Standing_Calf_Raises',
    'Standing_Low-Pulley_Deltoid_Raise',
    'Standing_Military_Press',
    'Thigh_Abductor',
    'Thigh_Adductor',
    'Triceps_Pushdown',
    'Triceps_Pushdown_-_V-Bar_Attachment',
    'Two-Arm_Dumbbell_Preacher_Curl',
    'Wide-Grip_Lat_Pulldown'
)),
    -- END GENERATED CATALOG MEMBERSHIP
    id SERIAL PRIMARY KEY,
    name VARCHAR(256) NOT NULL,
    historical_1rm NUMERIC(8,2),
    historical_1rm_updated_at TIMESTAMPTZ,
    historical_1rm_source_workout_id INTEGER REFERENCES workout(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    user_id VARCHAR(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    -- The user's own choice. NULL means a catalog match supplies the muscles.
    primary_muscles TEXT[],
    secondary_muscles TEXT[],
    CONSTRAINT exercise_user_id_name_key UNIQUE NULLS NOT DISTINCT (user_id, name),
    CONSTRAINT exercise_muscles_check CHECK (
        (primary_muscles IS NULL AND secondary_muscles IS NULL)
        OR (
            primary_muscles IS NOT NULL
            AND secondary_muscles IS NOT NULL
            AND cardinality(primary_muscles) > 0
            AND NOT primary_muscles && secondary_muscles
            AND primary_muscles || secondary_muscles <@ ARRAY[
                'chest', 'shoulders', 'traps', 'lats', 'middle back', 'lower back',
                'biceps', 'triceps', 'forearms', 'abdominals', 'glutes', 'quadriceps',
                'hamstrings', 'calves', 'adductors', 'abductors'
            ]
        )
    )
);

CREATE TABLE exercise_target (
    user_id varchar(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    exercise_id integer NOT NULL REFERENCES exercise(id) ON DELETE CASCADE,
    weight double precision CHECK (weight BETWEEN 0 AND 1000000),
    unit text NOT NULL CHECK (unit IN ('kg','lb')),
    reps integer CHECK (reps BETWEEN 0 AND 1000000),
    frequency integer CHECK (frequency BETWEEN 0 AND 1000000),
    version integer NOT NULL DEFAULT 1,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, exercise_id)
);

CREATE TABLE assistant_grant (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id varchar(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    client_id text NOT NULL,
    redirect_uri text NOT NULL,
    scope text NOT NULL,
    timezone text NOT NULL,
    challenge text,
    code_hash text UNIQUE,
    access_hash text UNIQUE,
    refresh_hash text UNIQUE,
    spent_refresh text[] NOT NULL DEFAULT '{}',
    access_until timestamptz,
    expires_at timestamptz NOT NULL,
    last_used timestamptz,
    permission_version integer NOT NULL DEFAULT 1
);

CREATE INDEX assistant_grant_owner ON assistant_grant(user_id);

CREATE TABLE assistant_draft (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id varchar(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    client_id text NOT NULL,
    fingerprint text NOT NULL,
    proposal jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, client_id, fingerprint)
);

-- Sets table
CREATE TABLE "set" (
    id SERIAL PRIMARY KEY,
    exercise_id INTEGER NOT NULL REFERENCES exercise(id) ON DELETE CASCADE,
    workout_id INTEGER NOT NULL REFERENCES workout(id) ON DELETE CASCADE,
    weight NUMERIC(10,1),
    timing JSONB CHECK (jsonb_typeof(timing) = 'object'),
    reps INTEGER NOT NULL,
    set_type VARCHAR(256) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ,
    user_id VARCHAR(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    exercise_order INTEGER NOT NULL,
    set_order INTEGER NOT NULL,
    CONSTRAINT weight_non_negative CHECK (weight IS NULL OR weight >= 0)
);

-- The conversation/run cycle and later-created workout table require these
-- references after all three tables exist (migration 00020).
ALTER TABLE ai_chat_conversation
    ADD FOREIGN KEY (latest_workout_draft_source_run_id) REFERENCES ai_chat_run(id) ON DELETE SET NULL,
    ADD FOREIGN KEY (latest_workout_draft_saved_workout_id) REFERENCES workout(id) ON DELETE SET NULL;

-- Indexes for foreign keys
CREATE INDEX idx_set_exercise_id ON "set"(exercise_id);
CREATE INDEX idx_set_workout_id ON "set"(workout_id);
CREATE INDEX idx_set_user_exercise_id ON "set"(user_id, exercise_id);

-- Additional indexes for performance
CREATE INDEX idx_exercise_historical_1rm_source_workout_id ON exercise(historical_1rm_source_workout_id) WHERE historical_1rm_source_workout_id IS NOT NULL;
CREATE INDEX idx_workout_user_date ON workout(user_id, date);
CREATE INDEX idx_workout_user_focus ON workout(user_id, workout_focus);
CREATE INDEX idx_user_feature_access_user_feature ON user_feature_access(user_id, feature_key, starts_at DESC);
CREATE INDEX idx_user_feature_access_active_lookup ON user_feature_access(user_id, starts_at DESC) WHERE revoked_at IS NULL;
CREATE INDEX idx_stripe_subscriptions_user_updated ON stripe_subscriptions(user_id, stripe_event_created_at DESC);
CREATE INDEX idx_stripe_subscriptions_customer ON stripe_subscriptions(stripe_customer_id);
CREATE INDEX idx_ai_chat_conversation_user_updated ON ai_chat_conversation(user_id, updated_at DESC, id DESC);
CREATE INDEX idx_ai_chat_message_conversation ON ai_chat_message(conversation_id, id ASC);
CREATE INDEX idx_ai_chat_run_conversation_created ON ai_chat_run(conversation_id, created_at DESC, id DESC);
CREATE UNIQUE INDEX idx_ai_chat_run_active_conversation ON ai_chat_run(conversation_id) WHERE status = 'streaming';
CREATE INDEX idx_ai_chat_stream_chunk_user_run_sequence ON ai_chat_stream_chunk(user_id, run_id, sequence ASC);
