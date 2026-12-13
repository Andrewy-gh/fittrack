# FitTrack

A full-stack fitness tracking application with a Go backend and React frontend.

<p align="center">
  <img src="docs/media/how-it-works.gif" alt="The FitTrack landing page's How it works section: as the page scrolls, a pinned phone plays real app clips of logging sets, repeating a past workout, and reviewing analytics." width="900">
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/app-screens-dark.png">
  <img src="docs/media/app-screens-light.png" alt="FitTrack on a phone: three Bench Press sets logged today, a repeated upper-body workout loaded as a new draft, and the analytics page with workout pace and an activity map.">
</picture>

## Connect an assistant

[Set up ChatGPT or Claude](docs/connected-assistants.md) to review training trends, compare goals and propose workouts for you to edit. Check the signed-in FitTrack account before approving each connection.

## Development

- [Local setup and commands](docs/development.md) · [Parallel worktrees](docs/worktrees.md) · [Environment](docs/environment.md)
- [Go API](server/README.md) · [React client](client/README.md) · [Generate API types](client/docs/api-type-generation.md)
- [Production triage](docs/production-triage.md) · [Billing](docs/stripe-billing.md) · [AI chat health](docs/ai-chat-health-triage.md)
