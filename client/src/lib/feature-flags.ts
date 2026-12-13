export const featureFlags = {
  exerciseAnimations:
    import.meta.env.VITE_ENABLE_EXERCISE_ANIMATIONS === "true",
  trainingGuidance: import.meta.env.VITE_ENABLE_TRAINING_GUIDANCE === "true",
};
