# FitTrack

A full-stack fitness tracking application with a Go backend and React frontend.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/fittrack-pwa-dark.webp">
  <img src="docs/media/fittrack-pwa-light.webp" alt="FitTrack on mobile: browse recent workouts, log a bench press set with a rest timer, and review training frequency on the activity calendar.">
</picture>

<p align="center">
  <a href="https://fittrack.fly.dev/#how-it-works-heading">See how FitTrack works →</a>
</p>

## Study exercise form in 3D

FitTrack includes interactive demos for exercises. You can rotate the view, zoom in, or watch a rep at half speed.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/deadlift-dark.gif">
  <img src="docs/media/deadlift-light.gif" width="640" alt="Deadlift shown from three-quarter and side views, then zoomed in from the side at half speed. The animation highlights the in-app playback and camera controls.">
</picture>

## Analytics

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/fittrack-analytics-dark.webp">
  <img src="docs/media/fittrack-analytics-light.webp" width="520" alt="FitTrack Analytics showing six months of synthetic demo data: a 26-week Activity calendar with steady weekly training and a Weekly Volume bar chart rising from roughly 15,000 to 37,000 pounds times reps with two lighter recovery weeks in mid-June and mid-August.">
</picture>

The **Activity** calendar shows working sets per day—stronger pink squares mean more working sets, and empty squares mark rest days. **Weekly Volume** totals working-set weight × reps across workouts (filterable by focus area): read the multi-week direction rather than any single dip, such as a lighter recovery week.

Select any exercise in Analytics to inspect estimated strength (1RM), percentage of max, and per-exercise volume across `W`, `M`, `6M`, and `Y` ranges.

## Connect an assistant

[Set up ChatGPT or Claude](docs/connected-assistants.md) to review training trends, compare goals and propose workouts for you to edit. Check the signed-in FitTrack account before approving each connection.

## Development

- [Parallel worktrees](docs/worktrees.md) · [Environment](docs/environment.md)
- [Go API](server/README.md) · [React client](client/README.md) · [Generate API types](client/docs/api-type-generation.md)
- [Production triage](docs/production-triage.md) · [Billing](docs/stripe-billing.md) · [AI chat health](docs/ai-chat-health-triage.md)
