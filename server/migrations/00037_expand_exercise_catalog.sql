-- +goose Up
-- Add metadata choices only. No exercise rows change.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
ALTER TABLE public.exercise
    DROP CONSTRAINT exercise_catalog_id_check,
    ADD CONSTRAINT exercise_catalog_id_check CHECK (catalog_id IN (
    'Barbell_Bench_Press_-_Medium_Grip',
    'Barbell_Curl',
    'Barbell_Deadlift',
    'Barbell_Full_Squat',
    'Bent_Over_Barbell_Row',
    'Calf_Press',
    'Crunches',
    'Dumbbell_Bench_Press',
    'Dumbbell_Lunges',
    'Dumbbell_Shoulder_Press',
    'Hammer_Curls',
    'Incline_Dumbbell_Press',
    'Leg_Extensions',
    'Leg_Press',
    'Lying_Leg_Curls',
    'One-Arm_Dumbbell_Row',
    'Plank',
    'Pullups',
    'Pushups',
    'Romanian_Deadlift',
    'Seated_Cable_Rows',
    'Seated_Calf_Raise',
    'Seated_Leg_Curl',
    'Side_Lateral_Raise',
    'Standing_Calf_Raises',
    'Triceps_Pushdown',
    'Triceps_Pushdown_-_V-Bar_Attachment',
    'Two-Arm_Dumbbell_Preacher_Curl',
    'Wide-Grip_Lat_Pulldown'
));

-- +goose Down
-- Validation fails atomically if any exercise still uses an added ID.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
ALTER TABLE public.exercise
    DROP CONSTRAINT exercise_catalog_id_check,
    ADD CONSTRAINT exercise_catalog_id_check CHECK (catalog_id IN (
    'Barbell_Bench_Press_-_Medium_Grip',
    'Barbell_Curl',
    'Barbell_Deadlift',
    'Barbell_Full_Squat',
    'Bent_Over_Barbell_Row',
    'Crunches',
    'Dumbbell_Bench_Press',
    'Dumbbell_Lunges',
    'Dumbbell_Shoulder_Press',
    'Hammer_Curls',
    'Incline_Dumbbell_Press',
    'Leg_Extensions',
    'Leg_Press',
    'Lying_Leg_Curls',
    'One-Arm_Dumbbell_Row',
    'Plank',
    'Pullups',
    'Pushups',
    'Romanian_Deadlift',
    'Seated_Cable_Rows',
    'Seated_Calf_Raise',
    'Side_Lateral_Raise',
    'Standing_Calf_Raises',
    'Triceps_Pushdown',
    'Wide-Grip_Lat_Pulldown'
));
