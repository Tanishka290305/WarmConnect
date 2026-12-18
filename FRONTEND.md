# WarmConnect frontend

A responsive winter assistance website built with React, TypeScript, Vite, Tailwind CSS, React Router and Lucide. The existing pages connect through the site navigation, request cards, and account menu.

## Run locally

Start DynamoDB Local and the Python API using the [README](README.md), then run `npm ci` and `npm run dev`. Run `npm run build` for type checking and a production build. In Amplify, use the [rewrite rule](infrastructure/amplify-rewrites.json) to serve React routes while preserving static assets.

## Accounts and data

Guest visitors can browse public records. Sign in with Cognito email to submit reports, list offers, pledge items, and manage commitments. With the local API's fixture flag and the Vite development flag enabled, choose the labelled reporter, donor, or organisation fixture on the sign-in screen to test permissions across separate sessions. Published requests, offers, and confirmed deliveries are loaded from DynamoDB. Features still showing illustrative data identify themselves as previews. See the [checklist](docs/progress.md) for their status.

