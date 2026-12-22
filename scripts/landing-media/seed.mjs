/** Seed guest workout history relative to the fixed capture clock. */
export function buildSeed(now, { includeOlderHistory = false } = {}) {
  const userId = "demo-user";
  const at = (daysAgo, hour = 18) => {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - daysAgo);
    d.setUTCHours(hour, 15, 0, 0);
    return d;
  };
  // At 390 CSS pixels the Analytics section fits 22 whole calendar columns.
  const olderOffsets = [];
  if (includeOlderHistory) {
    const gaps = [3, 2, 4, 2, 3, 2];
    for (let d = 148, i = 0; d > 83; d -= gaps[i++ % gaps.length]) {
      olderOffsets.push(d);
    }
  }
  const catalogDate = at((olderOffsets[0] ?? 81) + 5).toISOString();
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
    created_at: catalogDate,
    updated_at: catalogDate,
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

  [...olderOffsets, ...offsets].forEach((daysAgo, index) => {
    const workoutId = index + 1;
    const i = index - olderOffsets.length;
    const isOlder = i < 0;
    const t = isOlder ? i / olderOffsets.length / 2 : i / (offsets.length - 1);
    const setCount = isOlder ? [2, 4, 3, 3, 4][index % 5] : 3;
    const accessoryIndex = isOlder ? index : i;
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
          accessoryIndex % 4 < 2
            ? [6, lerp(135, 155, t), 8]
            : [5, undefined, 6 + Math.round(t * 4)],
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
      for (let s = 0; s < setCount; s++) {
        push(weight, s === setCount - 1 && i % 3 === 1 ? reps - 1 : reps, "working");
      }
    });
  });

  return {
    "fittrack-demo-exercises": exercises,
    "fittrack-demo-workouts": workouts,
    "fittrack-demo-sets": sets,
  };
}
