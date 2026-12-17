/** Seed twelve weeks of guest data relative to the fixed capture clock. */
export function buildSeed(now) {
  const userId = "demo-user";
  const at = (daysAgo, hour = 18) => {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - daysAgo);
    d.setUTCHours(hour, 15, 0, 0);
    return d;
  };
  const exercises = [
    "Barbell Squat",
    "Bench Press",
    "Deadlift",
    "Overhead Press",
    "Pull-ups",
    "Barbell Row",
  ].map((name, i) => ({
    id: i + 1,
    name,
    user_id: userId,
    created_at: at(86).toISOString(),
    updated_at: at(86).toISOString(),
  }));

  const offsets = [];
  // Alternating 3- and 2-day gaps ending yesterday: about 2.5 sessions a week.
  for (let d = 81, step = 3; d >= 1; d -= step, step = step === 3 ? 2 : 3) {
    offsets.push(d);
  }
  const workouts = [];
  const sets = [];
  const lerp = (from, to, t) => Math.round((from + (to - from) * t) / 5) * 5;
  const notes = {
    [offsets.length - 1]:
      "Bench: pause on chest, tuck elbows. Shoulder felt better. Try 195 next time.",
    [offsets.length - 2]: "Squat depth felt good. Brace harder on the last rep.",
    [offsets.length - 5]: "Deadlift grip slipping on set 3, use chalk.",
  };

  offsets.forEach((daysAgo, i) => {
    const workoutId = i + 1;
    const t = i / (offsets.length - 1);
    const upper = (offsets.length - 1 - i) % 2 === 0;
    const created = at(daysAgo).toISOString();
    workouts.push({
      id: workoutId,
      date: created.split("T")[0],
      notes: notes[i],
      workout_focus: upper ? "Upper Body" : "Lower Body",
      user_id: userId,
      created_at: created,
      updated_at: created,
    });
    const plan = upper
      ? [
          [2, lerp(165, 190, t), 5, 135],
          [4, lerp(95, 115, t), 6, 65],
          i % 4 < 2 ? [6, lerp(135, 155, t), 8] : [5, undefined, 6 + Math.round(t * 4)],
        ]
      : [
          [1, lerp(205, 245, t), 5, 135],
          [3, lerp(245, 295, t), 5, 185],
        ];
    plan.forEach(([exerciseId, weight, reps, warmup], exerciseOrder) => {
      let setOrder = 0;
      const push = (w, r, type) =>
        sets.push({
          id: sets.length + 1,
          exercise_id: exerciseId,
          workout_id: workoutId,
          weight: w,
          reps: r,
          set_type: type,
          exercise_order: exerciseOrder,
          set_order: setOrder++,
          user_id: userId,
          created_at: created,
        });
      if (warmup) push(warmup, 8, "warmup");
      for (let s = 0; s < 3; s++) {
        push(weight, s === 2 && i % 3 === 1 ? reps - 1 : reps, "working");
      }
    });
  });

  return {
    "fittrack-demo-exercises": exercises,
    "fittrack-demo-workouts": workouts,
    "fittrack-demo-sets": sets,
  };
}
